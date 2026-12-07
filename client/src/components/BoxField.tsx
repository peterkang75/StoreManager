// The compact field of the hiring forms (owner, 2026-12-07; mockup data/mockups/join-form.png): the label sits inside
// the field, so two or three short fields fit on one row of a phone. `need` = required and still empty: outlined red.
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const box = (need?: boolean) => `rounded-xl border-[1.5px] bg-white px-3 py-1.5 text-left focus-within:border-[#222222] ${need ? "border-[#ef4444]" : "border-[#dddddd]"}`;
const LABEL = "block truncate text-[11.5px] leading-tight text-[#6a6a6a]";
const VALUE = "block w-full min-w-0 border-0 bg-transparent p-0 text-[16px] leading-6 text-[#222222] outline-none placeholder:text-[#b8b8b8]";

type Common = { label: string; need?: boolean; className?: string };

export function TextBox({ label, need, className = "", testId, ...input }: Common & { testId?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className={`block ${box(need)} ${className}`}>
      <span className={LABEL}>{label}</span>
      <input {...input} className={VALUE} data-testid={testId} />
    </label>
  );
}

export function AreaBox({ label, need, className = "", testId, inputRef, ...input }: Common & { testId?: string; inputRef?: React.Ref<HTMLTextAreaElement> } & React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <label className={`block ${box(need)} ${className}`}>
      <span className={LABEL}>{label}</span>
      <textarea rows={3} ref={inputRef} {...input} className={`${VALUE} resize-none`} data-testid={testId} />
    </label>
  );
}

export function PickBox({ label, need, className = "", id, value, onChange, options, testId }: Common & { id?: string; value: string; onChange: (v: string) => void; options: readonly (readonly [string, string])[]; testId?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className={`h-auto w-full gap-1 shadow-none focus:ring-0 ${box(need)} ${className}`} data-testid={testId}>
        <span className="min-w-0 flex-1">
          <span className={LABEL}>{label}</span>
          <span className="block truncate text-[16px] leading-6 text-[#222222]"><SelectValue placeholder={<span className="text-[#b8b8b8]">Select</span>} /></span>
        </span>
      </SelectTrigger>
      <SelectContent>{options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}</SelectContent>
    </Select>
  );
}
