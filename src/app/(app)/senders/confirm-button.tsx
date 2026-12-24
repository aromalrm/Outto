"use client";

import { Button } from "@/components/ui/button";

/** A small secondary button that asks before submitting its form. */
export function ConfirmButton({ message, children }: { message: string; children: React.ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={(e) => {
        if (!window.confirm(message)) e.preventDefault();
      }}
    >
      {children}
    </Button>
  );
}
