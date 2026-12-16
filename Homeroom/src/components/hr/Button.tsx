import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Glass } from "./Glass";
import styles from "./Button.module.css";

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  /** quiet: an outlined chip for small secondary links, like "Add a Teams link". */
  variant?: "primary" | "secondary" | "ghost" | "quiet" | "danger";
  size?: "sm" | "md" | "lg";
  /** Round buttons hold one icon, like the hero play button. */
  shape?: "pill" | "round";
  icon?: ReactNode;
  isLoading?: boolean;
  isDisabled?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  {
    variant = "secondary",
    size = "md",
    shape = "pill",
    icon,
    isLoading,
    isDisabled,
    className,
    children,
    ...rest
  },
  ref,
) {
  // Primary actions are glass; the glass draws its own hover and press.
  const glass = variant === "primary";
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      disabled={isDisabled || isLoading}
      aria-busy={isLoading || undefined}
      data-variant={variant}
      data-size={size}
      data-shape={shape}
      data-glass-host={glass ? "" : undefined}
      className={[styles.button, className].filter(Boolean).join(" ")}
    >
      {glass && <Glass disabled={!!isDisabled} />}
      {isLoading ? <Loader2 aria-hidden className={styles.spin} /> : icon}
      {shape === "pill" && children}
    </button>
  );
});
