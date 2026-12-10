import type { Petition } from '@/types/petition.types';

export function petitionDeliveryLabelNumbers(petition: Pick<Petition, 'sampleLabelNumbers'>): string[] {
  const numbers = petition.sampleLabelNumbers;
  if (!numbers) return [];
  const year = String(Number(numbers.year) % 100).padStart(2, '0');
  return [...new Set([...((numbers.groups ?? []).flatMap((group) => [group.qc, group.lab])), numbers.qc, numbers.lab]
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) => `${value}/${year}`))];
}

export function petitionMatchesDeliveryLabel(petition: Pick<Petition, 'sampleLabelNumbers'>, search: string): boolean {
  const query = search.trim().toLowerCase();
  return !query || petitionDeliveryLabelNumbers(petition).some((number) => number.toLowerCase().includes(query));
}
