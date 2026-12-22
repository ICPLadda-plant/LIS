import { useMemo, useState } from "react";
import { useQuery, useQueries, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Thermometer, Droplets, CheckCircle2, Clock, RotateCcw,
  Radio, Printer, CalendarOff, History, ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { api, type EnvCheckRecord, type EnvHoliday, type LiveTempHum } from "@/lib/api";
import { evaluateEnv, fmtRange, isReadingStale, type EnvRoom } from "@/lib/dailyCheckEnv";
import { getCurrentDailyCheckPeriod, getDailyCheckPeriod, getDailyCheckPeriodLabel } from "@/lib/dailyCheckPeriod";
import { useAuth } from "@/context/AuthContext";
import { useEnvRooms } from "@/hooks/useEnvRooms";
import { formatDate, formatTime } from "@/lib/dateTime";
import PrintPreviewDialog from "@/components/lis/PrintPreviewDialog";
import EnvRecordForm, { ENV_RECORD_FORM_CSS } from "@/components/lis/EnvRecordForm";
import { currentMonthStr, monthRange } from "@/lib/balanceControlChart";

interface EnvDraft {
  temperature: string;
  humidity: string;
  note: string;
  prefilledFrom?: string; // receivedAt ของค่าสดที่ pre-fill ไว้ (กันการ pre-fill ซ้ำ)
}

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtTime = (iso: string) => formatTime(iso);
const emptyDraft = (): EnvDraft => ({ temperature: "", humidity: "", note: "" });
const isSunday = (date: string) => new Date(`${date}T00:00:00`).getDay() === 0;

const EnvironmentCheckPage = () => {
  const { user } = useAuth();
  const { rooms } = useEnvRooms();
  const queryClient = useQueryClient();
  const todayLabel = formatDate(new Date());
  const currentPeriod = getCurrentDailyCheckPeriod();
  const currentPeriodLabel = getDailyCheckPeriodLabel(currentPeriod);
  const currentPeriodHint = currentPeriod === "morning"
    ? "08:00–12:00"
    : currentPeriod === "afternoon"
      ? "13:00–17:00"
      : "เปิด 08:00–12:00 และ 13:00–17:00";

  const [drafts, setDrafts] = useState<Record<string, EnvDraft>>({});
  // ช่องที่กำลังพิมพ์อยู่ — ยังไม่ประเมินเกณฑ์จนกว่าจะออกจากช่อง (กรอกเลขครบก่อน)
  const [typingField, setTypingField] = useState<string | null>(null);
  // วันที่ที่เลือกของแต่ละห้อง (ไม่ได้เลือก = วันนี้)
  const [roomDates, setRoomDates] = useState<Record<string, string>>({});
  const today = todayStr();
  const dateOf = (slug: string) => roomDates[slug] ?? today;
  const otherDates = [...new Set(rooms.map((r) => dateOf(r.slug)))].filter((d) => d !== today);
  const [formRoom, setFormRoom] = useState<EnvRoom | null>(null);
  const [formMonth, setFormMonth] = useState(() => currentMonthStr());
  const formRange = monthRange(formMonth);

  // Log การบันทึกรายเดือนของแต่ละห้อง
  const [logRoom, setLogRoom] = useState<string | null>(null);
  const [logMonth, setLogMonth] = useState(() => currentMonthStr());
  const [showLog, setShowLog] = useState(false);
  const logRange = monthRange(logMonth);
  const logRoomSlug = logRoom ?? rooms[0]?.slug;
  const { data: logRecords = [], isLoading: logLoading } = useQuery({
    queryKey: ["env-checks", "log", logRoomSlug, logMonth],
    queryFn: () => api.getEnvChecks({ room: logRoomSlug!, from: logRange!.from, to: logRange!.to }),
    enabled: showLog && !!logRoomSlug && !!logRange,
  });
  // วันล่าสุดขึ้นก่อน แต่ในวันเดียวกันเรียงเช้าก่อนบ่าย
  const sortedLog = [...logRecords].sort((a, b) => b.date.localeCompare(a.date) || a.checkedAt.localeCompare(b.checkedAt));

  const { data: formRecords = [] } = useQuery({
    queryKey: ["env-checks", "form", formRoom?.slug, formMonth],
    queryFn: () => api.getEnvChecks({ room: formRoom!.slug, from: formRange!.from, to: formRange!.to }),
    enabled: !!formRoom && !!formRange,
  });
  const { data: formHolidays = [] } = useQuery({
    queryKey: ["env-holidays", "form", formRoom?.slug, formMonth],
    queryFn: () => api.getEnvHolidays({ room: formRoom!.slug, from: formRange!.from, to: formRange!.to }),
    enabled: !!formRoom && !!formRange,
  });

  const { data: todayRecords = [] } = useQuery({
    queryKey: ["env-checks", "today"],
    queryFn: () => api.getEnvChecks({ date: today }),
    refetchOnWindowFocus: true,
  });

  const otherDateQueries = useQueries({
    queries: otherDates.map((date) => ({
      queryKey: ["env-checks", "date", date],
      queryFn: () => api.getEnvChecks({ date }),
    })),
  });
  const recordsByDate: Record<string, EnvCheckRecord[]> = { [today]: todayRecords };
  otherDates.forEach((d, i) => { recordsByDate[d] = otherDateQueries[i]?.data ?? []; });

  const holidayDates = [today, ...otherDates];
  const holidayQueries = useQueries({
    queries: holidayDates.map((date) => ({
      queryKey: ["env-holidays", date],
      queryFn: () => api.getEnvHolidays({ date }),
    })),
  });
  const holidayFor = (slug: string): EnvHoliday | undefined =>
    holidayQueries[holidayDates.indexOf(dateOf(slug))]?.data?.find((h) => h.room === slug);

  const cancelHolidayMutation = useMutation({
    mutationFn: api.deleteEnvHoliday,
    onSuccess: () => {
      toast.success("ยกเลิกวันหยุดแล้ว");
      queryClient.invalidateQueries({ queryKey: ["env-holidays"] });
    },
    onError: (err: Error) => toast.error(err.message || "ยกเลิกไม่สำเร็จ"),
  });

  const { data: liveReadings = [] } = useQuery({
    queryKey: ["temphum", "live"],
    queryFn: api.getLiveTempHum,
    refetchInterval: 30000, // Node-RED pushes ~every 60s; poll at 30s
    refetchOnWindowFocus: true,
  });

  // GET /temphum คืน history เรียงใหม่สุดก่อน → เก็บ "ค่าล่าสุดต่อ board"
  // (ค่าที่บันทึกล่าสุด ไม่ใช่ stream สดต่อเนื่อง — การ capture สดผ่าน trigger flow
  //  ของ /temphum รอทำภายหลัง)
  const liveByBoard = useMemo(() => {
    const map: Record<string, LiveTempHum> = {};
    for (const r of liveReadings) if (!map[r.board]) map[r.board] = r;
    return map;
  }, [liveReadings]);

  const sensorAgeMinutes = useMemo(() => {
    if (liveReadings.length === 0) return null;
    // Find the most stale reading across all boards
    let maxAge = 0;
    for (const r of liveReadings) {
      if (!r.receivedAt) continue;
      const diff = Date.now() - new Date(r.receivedAt).getTime();
      const age = Math.floor(diff / 60000);
      if (age > maxAge) maxAge = age;
    }
    return maxAge > 0 ? maxAge : null;
  }, [liveReadings]);

  const latestByRoom = useMemo(() => {
    const map: Record<string, EnvCheckRecord> = {};
    if (!currentPeriod) return map;
    for (const r of todayRecords) {
      const recordPeriod = r.period ?? getDailyCheckPeriod(r.checkedAt);
      if (recordPeriod !== currentPeriod) continue;
      if (!map[r.room]) map[r.room] = r;
    }
    return map;
  }, [todayRecords, currentPeriod]);

  const liveForRoom = (room: EnvRoom): LiveTempHum | undefined =>
    room.boardId ? liveByBoard[room.boardId] : undefined;

  const getDraft = (room: EnvRoom): EnvDraft => {
    const existing = drafts[room.slug];
    if (existing) return existing;
    // pre-fill ครั้งแรกจากค่าสด (ถ้ามี)
    const live = liveForRoom(room);
    if (live && (live.temp != null || live.hum != null)) {
      return {
        temperature: live.temp != null ? String(live.temp) : "",
        humidity: live.hum != null ? String(live.hum) : "",
        note: "",
        prefilledFrom: live.receivedAt,
      };
    }
    return emptyDraft();
  };

  const setField = (slug: string, patch: Partial<EnvDraft>) =>
    setDrafts((prev) => ({ ...prev, [slug]: { ...(prev[slug] ?? emptyDraft()), ...patch } }));

  const pullLatest = (room: EnvRoom) => {
    const live = liveForRoom(room);
    if (!live) {
      toast.error("ยังไม่มีค่าจากเซนเซอร์");
      return;
    }
    setField(room.slug, {
      temperature: live.temp != null ? String(live.temp) : "",
      humidity: live.hum != null ? String(live.hum) : "",
      prefilledFrom: live.receivedAt,
    });
  };

  const createMutation = useMutation({
    mutationFn: api.createEnvCheck,
    onSuccess: (_data, vars) => {
      const room = rooms.find((r) => r.slug === vars.room)!;
      const pass = evaluateEnv(vars.temperature, vars.humidity, room).status === "pass";
      if (pass) toast.success(`${room.label} อยู่ในเกณฑ์`);
      else toast.warning(`${room.label} เกินเกณฑ์`);
      queryClient.invalidateQueries({ queryKey: ["env-checks"] });
      setDrafts((prev) => {
        const c = { ...prev };
        delete c[vars.room];
        return c;
      });
    },
    onError: (err: Error) => toast.error(err.message || "บันทึกไม่สำเร็จ"),
  });

  const handleSave = (room: EnvRoom) => {
    if (!currentPeriod) {
      toast.error("Daily Check บันทึกได้เฉพาะช่วงเช้า 08:00-12:00 หรือบ่าย 13:00-17:00");
      return;
    }
    const d = getDraft(room);
    if (d.temperature === "" || d.humidity === "") {
      toast.error("กรุณากรอกอุณหภูมิและความชื้น");
      return;
    }
    const temperature = parseFloat(d.temperature);
    const humidity = parseFloat(d.humidity);
    if (isNaN(temperature) || isNaN(humidity)) {
      toast.error("ค่าอุณหภูมิ/ความชื้นไม่ถูกต้อง");
      return;
    }
    if (evaluateEnv(temperature, humidity, room).status === "fail") {
      toast.error("ค่าเกินเกณฑ์ ไม่สามารถบันทึกได้");
      return;
    }
    if (!user?.name) {
      toast.error("ไม่พบชื่อผู้ใช้งานปัจจุบัน");
      return;
    }
    createMutation.mutate({
      room: room.slug,
      roomName: room.label,
      temperature,
      humidity,
      tempMin: room.tempMin,
      tempMax: room.tempMax,
      humidityMin: room.humidityMin,
      humidityMax: room.humidityMax,
      note: d.note.trim(),
      recorder: user.name,
      recorderId: user.id,
      recorderEmail: user.email,
    });
  };

  const handleRecheck = (slug: string) =>
    setDrafts((prev) => ({ ...prev, [slug]: emptyDraft() }));

  const checkedCount = Object.keys(latestByRoom).length;
  const passCount = Object.values(latestByRoom).filter((r) => r.status === "pass").length;

  // ค่าล่าสุดของวันที่เลือก (วันอื่นแสดงอย่างเดียว ไม่จำกัดรอบ)
  const recordFor = (slug: string): EnvCheckRecord | undefined => {
    const date = dateOf(slug);
    return date === today ? latestByRoom[slug] : recordsByDate[date]?.find((r) => r.room === slug);
  };

  return (
    <>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            อุณหภูมิ/ความชื้น — ตรวจประจำวัน
          </h2>
          <p className="text-sm text-muted-foreground">ประจำวัน — {todayLabel} · รอบ{currentPeriodLabel} ({currentPeriodHint})</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant="outline" className="text-sm gap-1 py-1 px-3">
            รอบ{currentPeriodLabel}
          </Badge>
          <Badge variant="outline" className="text-sm gap-1 py-1 px-3">
            <Clock className="w-3.5 h-3.5" /> ตรวจแล้ว {checkedCount}/{rooms.length}
          </Badge>
          <Badge className="text-sm gap-1 py-1 px-3 bg-green-100 text-green-700 border-green-300">
            <CheckCircle2 className="w-3.5 h-3.5" /> ผ่าน {passCount}/{rooms.length}
          </Badge>
        </div>
      </div>

      {sensorAgeMinutes != null && sensorAgeMinutes > 10 && (
        <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700 mb-3">
          <span>🔴</span>
          <span>ข้อมูล sensor เก่า {sensorAgeMinutes} นาที — กรุณาตรวจสอบ Node-RED</span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {rooms.map((room) => {
              const selectedDate = dateOf(room.slug);
              const isToday = selectedDate === today;
              const sunday = isSunday(selectedDate);
              const holiday = holidayFor(room.slug);
              const todayRec = recordFor(room.slug);
              const canRecord = isToday && !!currentPeriod;
              const d = getDraft(room);
              const live = liveForRoom(room);
              const liveStale = live ? isReadingStale(live.receivedAt, Date.now()) : false;
              const isCheckedToday = !!todayRec;
              const dirty = !!drafts[room.slug] && (drafts[room.slug].temperature !== "" || drafts[room.slug].humidity !== "");
              const showResult = (isCheckedToday && !dirty) || (!isToday && !!todayRec);
              const allPass = todayRec?.status === "pass";

              const dateInput = (
                <Input
                  type="date"
                  aria-label={`วันที่ ${room.label}`}
                  value={selectedDate}
                  max={today}
                  onChange={(e) => setRoomDates((prev) => ({ ...prev, [room.slug]: e.target.value || today }))}
                  className="h-8 text-sm"
                />
              );

              if (sunday || holiday) {
                return (
                  <Card key={room.slug} className="bg-muted shadow-sm">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base flex items-center gap-2 text-muted-foreground">
                        <CalendarOff className="w-4 h-4" />
                        {room.label}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {dateInput}
                      <p className="text-sm font-medium text-muted-foreground">
                        {sunday ? "วันอาทิตย์ — วันหยุด" : "วันหยุด / ไม่ได้ทำงาน"}
                      </p>
                      {holiday && (
                        <>
                          <p className="text-xs text-muted-foreground">เหตุผล: {holiday.reason}</p>
                          <p className="text-xs text-muted-foreground">ผู้บันทึก: {holiday.recorder}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            className="w-full"
                            disabled={cancelHolidayMutation.isPending}
                            onClick={() => cancelHolidayMutation.mutate(holiday._id)}
                          >
                            ยกเลิกวันหยุด
                          </Button>
                        </>
                      )}
                    </CardContent>
                  </Card>
                );
              }

              const tNum = typingField === room.slug + ":t" ? NaN : parseFloat(d.temperature);
              const hNum = typingField === room.slug + ":h" ? NaN : parseFloat(d.humidity);
              // เช็กแยกทีละช่อง: กรอกช่องเดียวก็ต้องขึ้นแดงทันทีถ้าเกิน
              const ev = !showResult && (!isNaN(tNum) || !isNaN(hNum)) ? evaluateEnv(tNum, hNum, room) : null;
              const tempFail = !!ev && !isNaN(tNum) && ev.tempStatus === "fail";
              const humFail = !!ev && !isNaN(hNum) && ev.humidityStatus === "fail";
              const outOfRange = tempFail || humFail;
              const liveEval = ev && (outOfRange || ev.status === "pass")
                ? { status: outOfRange ? "fail" : "pass", tempStatus: tempFail ? "fail" : "pass", humidityStatus: humFail ? "fail" : "pass" }
                : null;

              return (
                <Card
                  key={room.slug}
                  className={`shadow-sm transition-all ${
                    showResult ? (allPass ? "border-green-200 bg-green-50/30" : "border-red-200 bg-red-50/30") : ""
                  }`}
                >
                  <CardHeader className="pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle title={room.label} className="flex min-w-0 items-center gap-2 whitespace-nowrap rounded-md bg-primary/10 px-2.5 py-1 text-base text-primary">
                        <Thermometer className="w-4 h-4 shrink-0 text-primary" />
                        <span className="truncate">{room.label}</span>
                      </CardTitle>
                      <div className="ml-auto flex shrink-0 items-center gap-2">
                        {showResult && todayRec && (
                          <Badge className={`text-xs gap-1 ${allPass ? "bg-green-100 text-green-700 border-green-300" : "bg-red-100 text-red-700 border-red-300"}`}>
                            {allPass ? <><CheckCircle2 className="w-3 h-3" /> ผ่าน</> : "ไม่ผ่าน"}
                          </Badge>
                        )}
                        <Input
                          type="month"
                          aria-label={`ประจำเดือนที่จะพิมพ์ ${room.label}`}
                          value={formMonth}
                          max={currentMonthStr()}
                          onChange={(e) => e.target.value && setFormMonth(e.target.value)}
                          className="h-7 w-36 border-2 border-primary bg-primary/10 px-2 text-sm font-semibold text-primary md:text-sm"
                        />
                        <Button size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setFormRoom(room)}>
                          <Printer className="w-3.5 h-3.5" /> Print
                        </Button>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      เกณฑ์ {fmtRange(room.tempMin, room.tempMax)} °C / {fmtRange(room.humidityMin, room.humidityMax)} %RH
                    </p>
                    {showResult && todayRec && (
                      <p className="text-xs text-muted-foreground">
                        ตรวจล่าสุด: {fmtTime(todayRec.checkedAt)} โดย {todayRec.recorder}
                      </p>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {dateInput}

                    {/* แหล่งค่า */}
                    {!showResult && isToday && (
                      <div className="flex items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1.5">
                        <span className={`flex items-center gap-1.5 text-xs ${liveStale ? "text-amber-600" : "text-muted-foreground"}`}>
                          <Radio className={`w-3.5 h-3.5 ${live ? (liveStale ? "text-amber-500" : "text-green-500") : "text-muted-foreground/50"}`} />
                          {live
                            ? liveStale
                              ? `เซนเซอร์ค้าง • ล่าสุด ${live.receivedAt ? fmtTime(live.receivedAt) : "-"}`
                              : `เซนเซอร์ • อัปเดต ${live.receivedAt ? fmtTime(live.receivedAt) : "-"}`
                            : "ไม่มีเซนเซอร์ — กรอกเอง"}
                        </span>
                        {live && (
                          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => pullLatest(room)}>
                            ดึงค่าล่าสุด
                          </Button>
                        )}
                      </div>
                    )}

                    {/* อุณหภูมิ */}
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1">
                        <Thermometer className="w-3.5 h-3.5" /> อุณหภูมิ (°C)
                      </label>
                      <Input
                        type="number"
                        step="0.1"
                        placeholder={showResult && todayRec ? String(todayRec.temperature) : "เช่น 22.5"}
                        value={d.temperature}
                        onChange={(e) => setField(room.slug, { temperature: e.target.value })}
                        onFocus={() => setTypingField(room.slug + ":t")}
                        onBlur={() => setTypingField(null)}
                        disabled={createMutation.isPending || !canRecord}
                        aria-invalid={liveEval?.tempStatus === "fail"}
                        className={`text-sm h-9 ${liveEval?.tempStatus === "fail" ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                      />
                    </div>

                    {/* ความชื้น */}
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 flex items-center gap-1">
                        <Droplets className="w-3.5 h-3.5" /> ความชื้น (%RH)
                      </label>
                      <Input
                        type="number"
                        step="0.1"
                        placeholder={showResult && todayRec ? String(todayRec.humidity) : "เช่น 55"}
                        value={d.humidity}
                        onChange={(e) => setField(room.slug, { humidity: e.target.value })}
                        onFocus={() => setTypingField(room.slug + ":h")}
                        onBlur={() => setTypingField(null)}
                        disabled={createMutation.isPending || !canRecord}
                        aria-invalid={liveEval?.humidityStatus === "fail"}
                        className={`text-sm h-9 ${liveEval?.humidityStatus === "fail" ? "border-red-500 focus-visible:ring-red-500" : ""}`}
                      />
                    </div>

                    {/* จองพื้นที่ไว้เสมอ: ข้อความโผล่ตอน blur จะดันปุ่มบันทึกลง ทำให้คลิกแรกหลุด */}
                    {!showResult && (
                      <p className={`min-h-4 text-xs ${liveEval?.status === "pass" ? "text-green-600" : "text-red-600"}`}>
                        {liveEval && (liveEval.status === "pass" ? "อยู่ในเกณฑ์" : "เกินเกณฑ์ — บันทึกไม่ได้")}
                        {liveEval?.tempStatus === "fail" ? " • อุณหภูมิ" : ""}
                        {liveEval?.humidityStatus === "fail" ? " • ความชื้น" : ""}
                      </p>
                    )}

                    {/* หมายเหตุ */}
                    {!showResult && (
                      <div>
                        <label className="text-xs font-medium text-muted-foreground mb-1 block">
                          หมายเหตุ
                        </label>
                        <Textarea
                          rows={2}
                          placeholder="บันทึกเพิ่มเติม / การแก้ไข"
                          value={d.note}
                          onChange={(e) => setField(room.slug, { note: e.target.value })}
                          disabled={createMutation.isPending || !canRecord}
                          className="text-sm"
                        />
                      </div>
                    )}

                    {!isToday && !todayRec && (
                      <p className="text-xs text-muted-foreground">ไม่มีบันทึกในวันนี้</p>
                    )}

                    {showResult && todayRec?.note && (
                      <p className="text-xs text-muted-foreground">หมายเหตุ: {todayRec.note}</p>
                    )}

                    {/* ผู้บันทึก */}
                    <div>
                      <label className="text-xs font-medium text-muted-foreground mb-1 block">ผู้บันทึก</label>
                      <Input value={showResult && todayRec ? todayRec.recorder : (user?.name ?? "")} readOnly disabled className="text-xs h-8 bg-muted/40" />
                    </div>

                    {!isToday ? null : showResult ? (
                      <Button variant="outline" className="w-full gap-2" onClick={() => handleRecheck(room.slug)}>
                        <RotateCcw className="w-4 h-4" /> บันทึกซ้ำ
                      </Button>
                    ) : (
                      <Button
                        className="w-full gap-2"
                        onClick={() => handleSave(room)}
                        disabled={createMutation.isPending || !currentPeriod || outOfRange}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {!currentPeriod
                          ? "นอกเวลาบันทึก"
                          : createMutation.isPending && createMutation.variables?.room === room.slug
                            ? "กำลังบันทึก..."
                            : "บันทึกผล"}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              );
            })}
      </div>

      <Card className="mt-6 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base font-semibold">
              <button
                type="button"
                aria-expanded={showLog}
                onClick={() => setShowLog((v) => !v)}
                className="flex items-center gap-2 rounded-md hover:text-primary"
              >
                <History className="w-4 h-4 text-primary" /> ประวัติการบันทึกรายเดือน
                <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform ${showLog ? "rotate-180" : ""}`} />
              </button>
            </CardTitle>
            {showLog && <div className="flex flex-wrap items-center gap-2">
              {rooms.map((r) => (
                <Button
                  key={r.slug}
                  size="sm"
                  variant={r.slug === logRoomSlug ? "default" : "outline"}
                  onClick={() => setLogRoom(r.slug)}
                >
                  {r.label}
                </Button>
              ))}
              <Input
                type="month"
                aria-label="เดือนของประวัติ"
                value={logMonth}
                max={currentMonthStr()}
                onChange={(e) => e.target.value && setLogMonth(e.target.value)}
                className="h-9 w-40 text-sm"
              />
            </div>}
          </div>
        </CardHeader>
        {showLog && <CardContent>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">วันที่</th>
                  <th className="px-3 py-2 text-left font-medium">รอบ</th>
                  <th className="px-3 py-2 text-left font-medium">เวลา</th>
                  <th className="px-3 py-2 text-right font-medium">อุณหภูมิ (°C)</th>
                  <th className="px-3 py-2 text-right font-medium">ความชื้น (%RH)</th>
                  <th className="px-3 py-2 text-left font-medium">ผล</th>
                  <th className="px-3 py-2 text-left font-medium">ผู้บันทึก</th>
                  <th className="px-3 py-2 text-left font-medium">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sortedLog.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">
                      {logLoading ? "กำลังโหลด..." : "ยังไม่มีการบันทึกในเดือนนี้"}
                    </td>
                  </tr>
                ) : (
                  sortedLog.map((r, i) => (
                    <tr key={r._id ?? r.checkedAt}>
                      {/* วันเดียวกันรวมช่องวันที่เป็นช่องเดียว (log เรียงตามเวลา วันเดียวกันจึงติดกัน) */}
                      {sortedLog[i - 1]?.date !== r.date && (
                        <td className="px-3 py-2 align-top" rowSpan={sortedLog.filter((x) => x.date === r.date).length}>
                          {formatDate(r.date)}
                        </td>
                      )}
                      <td className="px-3 py-2">{getDailyCheckPeriodLabel(r.period ?? getDailyCheckPeriod(r.checkedAt))}</td>
                      <td className="px-3 py-2">{fmtTime(r.checkedAt)}</td>
                      <td className={`px-3 py-2 text-right ${r.tempStatus === "fail" ? "text-red-600" : ""}`}>{r.temperature.toFixed(1)}</td>
                      <td className={`px-3 py-2 text-right ${r.humidityStatus === "fail" ? "text-red-600" : ""}`}>{r.humidity.toFixed(1)}</td>
                      <td className="px-3 py-2">
                        <Badge variant={r.status === "pass" ? "green-soft" : "red-soft"}>{r.status === "pass" ? "ผ่าน" : "ไม่ผ่าน"}</Badge>
                      </td>
                      <td className="px-3 py-2">{r.recorder}</td>
                      <td className="px-3 py-2 text-muted-foreground">{r.note || "-"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>}
      </Card>

      {formRoom && (
        <PrintPreviewDialog
          open
          onOpenChange={(open) => !open && setFormRoom(null)}
          docType="daily-check-report"
          title={`บันทึกอุณหภูมิและความชื้น — ${formRoom.label}`}
          css={ENV_RECORD_FORM_CSS}
        >
          <EnvRecordForm room={formRoom} records={formRecords} holidays={formHolidays} />
        </PrintPreviewDialog>
      )}
    </>
  );
};

export default EnvironmentCheckPage;
