import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PERSON_ALL, PERSON_NONE } from '@/lib/personFilter';

interface Props {
  value: string;
  onChange: (value: string) => void;
  names: string[];
  hasNone: boolean;
}

export default function PersonFilterSelect({ value, onChange, names, hasNone }: Props) {
  return (
    <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? PERSON_ALL : v)}>
      <SelectTrigger className="w-44" aria-label="กรองตามคน">
        <SelectValue placeholder="ทุกคน" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">ทุกคน</SelectItem>
        {names.map((name) => (
          <SelectItem key={name} value={name}>{name}</SelectItem>
        ))}
        {hasNone && <SelectItem value={PERSON_NONE}>ยังไม่มีผู้รับ</SelectItem>}
      </SelectContent>
    </Select>
  );
}
