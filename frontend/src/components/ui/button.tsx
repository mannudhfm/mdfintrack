import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/utils/classes";

const variants = cva("button", {
  variants: {
    variant: {
      primary: "button-primary",
      outline: "button-outline",
      ghost: "button-ghost",
    },
  },
  defaultVariants: { variant: "outline" },
});

type Props = ComponentProps<"button"> &
  VariantProps<typeof variants> & { asChild?: boolean };

export function Button({ className, variant, asChild, type, ...props }: Props) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={cn(variants({ variant }), className)}
      type={asChild ? undefined : (type ?? "button")}
      {...props}
    />
  );
}
