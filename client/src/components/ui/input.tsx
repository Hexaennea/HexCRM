import * as React from "react";

import { cn } from "@/lib/utils";

// shadcn/ui Input. Tailwind preflight is off in this app, so border style and
// outline are set explicitly.
const Input = React.forwardRef<HTMLInputElement, React.ComponentProps<"input">>(({ className, type, ...props }, ref) => (
  <input
    type={type}
    className={cn(
      "flex h-11 w-full rounded-md border border-solid border-input bg-white px-3 py-2 text-[15px] outline-none transition-shadow",
      "placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-secondary",
      "disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive",
      className,
    )}
    ref={ref}
    {...props}
  />
));
Input.displayName = "Input";

export { Input };
