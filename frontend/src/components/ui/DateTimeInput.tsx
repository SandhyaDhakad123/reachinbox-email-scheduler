import { Input } from "./Input";

interface DateTimeInputProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  min?: string;
  error?: string;
}

export function DateTimeInput({
  label,
  value,
  onChange,
  min,
  error,
}: DateTimeInputProps) {
  return (
    <Input
      error={error}
      label={label}
      min={min}
      name="scheduledAt"
      onChange={(event) => onChange(event.target.value)}
      type="datetime-local"
      value={value}
    />
  );
}
