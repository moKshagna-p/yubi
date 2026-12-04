import type * as React from "react"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const variants = {
  default: "bg-primary text-primary-foreground hover:bg-primary/85",
  outline: "border-border bg-card hover:bg-muted",
  ghost: "hover:bg-muted",
}

function Button({ className, variant = "default", asChild = false, ...props }: React.ComponentProps<"button"> & { variant?: keyof typeof variants; asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button"
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      className={cn("inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md border border-transparent px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0", variants[variant], className)}
      {...props}
    />
  )
}

export { Button }
