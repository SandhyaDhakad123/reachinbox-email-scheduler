import { toLocalDateTimeInput } from "./format";

export function getTomorrowSchedule(value: string, hour?: number): string {
  const selected = value ? new Date(value) : new Date();
  const date = Number.isNaN(selected.getTime()) ? new Date() : selected;
  date.setDate(date.getDate() + 1);
  if (hour === undefined) {
    date.setSeconds(0, 0);
  } else {
    date.setHours(hour, 0, 0, 0);
  }
  return toLocalDateTimeInput(date);
}
