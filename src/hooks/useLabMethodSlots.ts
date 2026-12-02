import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import {
  buildCommonNameToSlots,
  type MasterItemRaw,
  type SimpleMethodEntry,
} from '@/lib/labSubstanceGroups';

/** ข้อมูล method ต่อสาร (simple method + master item + method registry) ใช้ทั้งบอร์ด Assign และ dialog เริ่มงาน */
export function useLabMethodSlots() {
  const methodsQuery = useQuery({
    queryKey: ['methods'],
    queryFn: () => api.getMethods(),
    staleTime: 5 * 60_000,
  });

  const masterItemsQuery = useQuery<MasterItemRaw[]>({
    queryKey: ['master-items-method-keys'],
    queryFn: async () => {
      // ใช้ endpoint เบา (item_no + common_name, cache ERP ฝั่ง server) แทน /master-items ทั้งก้อน
      const res = await api.get<unknown>('/master-items/method-keys');
      const payload = res.data.data;
      if (Array.isArray(payload)) return payload as MasterItemRaw[];
      if (payload && typeof payload === 'object') {
        const arr =
          (payload as { data?: unknown }).data ??
          (payload as { items?: unknown }).items;
        if (Array.isArray(arr)) return arr as MasterItemRaw[];
      }
      return [];
    },
    staleTime: 5 * 60_000,
  });

  const simpleMethodsQuery = useQuery<SimpleMethodEntry[]>({
    queryKey: ['simple-methods'],
    queryFn: async () => {
      const res = await api.get<SimpleMethodEntry[]>('/simple-methods');
      // Keep raw entries — readSlotMethods normalises new `methods` and legacy `instruments`.
      return (res.data.data ?? []).map((entry) => ({
        itemNo: entry.itemNo,
        methods: entry.methods,
        instruments: entry.instruments,
      }));
    },
    staleTime: 5 * 60_000,
  });

  const registryMethods = useMemo(() => methodsQuery.data ?? [], [methodsQuery.data]);
  const masterItems = masterItemsQuery.data;
  const simpleMethods = simpleMethodsQuery.data;
  const methodByCode = useMemo(
    () => new Map(registryMethods.map((m) => [m.code, m])),
    [registryMethods],
  );
  const commonNameToSlots = useMemo(
    () => buildCommonNameToSlots(masterItems ?? [], simpleMethods ?? []),
    [masterItems, simpleMethods],
  );

  // ยังไม่มีข้อมูลครบ (โหลดครั้งแรก/โหลดพลาด) ห้ามสรุปว่า "ยังไม่ได้ตั้ง method"
  const queries = [methodsQuery, masterItemsQuery, simpleMethodsQuery];
  const loading = queries.some((q) => q.isPending && q.fetchStatus !== 'idle');
  const error = queries.find((q) => q.isError && q.data === undefined)?.error ?? null;
  const refetch = () => {
    queries.forEach((q) => { if (q.isError) void q.refetch(); });
  };

  return { registryMethods, methodByCode, commonNameToSlots, loading, error, refetch };
}

