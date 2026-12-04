import type * as React from "react"
import { cn } from "@/lib/utils"

const variants = {
  default: "bg-primary text-primary-foreground",
  secondary: "bg-secondary text-secondary-foreground",
  outline: "border-border text-foreground",
  destructive: "bg-destructive/10 text-destructive",
}

function Badge({ className, variant = "default", ...props }: React.ComponentProps<"span"> & { variant?: keyof typeof variants }) {
  return (
    <span
      data-slot="badge"
      data-variant={variant}
      className={cn("inline-flex w-fit shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-2.5 py-1 text-xs leading-none font-medium", variants[variant], className)}
      {...props}
    />
  )
}

export { Badge }
