import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";

/**
 * A Settings view's Reset to defaults: a quiet button at the end of the view that asks first
 * (`title`, and `description` saying what comes back and what stays), then calls `onReset`. The
 * caller toasts what it came to.
 */
export function ResetDefaults({
  title,
  description,
  disabled = false,
  onReset,
}: {
  title: string;
  description: string;
  disabled?: boolean;
  onReset: () => void;
}) {
  const confirm = useConfirm();
  return (
    <>
      <Button
        type="button"
        variant="quiet"
        size="compact"
        className="w-fit"
        disabled={disabled}
        onClick={() => {
          confirm.ask({ title, description, confirmLabel: "Reset", onConfirm: onReset });
        }}
      >
        <RotateCcw aria-hidden /> Reset to defaults
      </Button>
      {confirm.dialog}
    </>
  );
}
