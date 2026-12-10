import * as React from "react";

import { cn } from "@/lib/utils";

// shadcn/ui Label (plain <label>; no Radix dependency needed here).
const Label = React.forwardRef<HTMLLabelElement, React.ComponentProps<"label">>(({ className, ...props }, ref) => (
  <label ref={ref} className={cn("text-[13px] font-bold leading-none text-[#3d4a5c]", className)} {...props} />
));
Label.displayName = "Label";

export { Label };
