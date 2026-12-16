import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import styles from "./Input.module.css";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "disabled"> & {
  label?: ReactNode;
  /** Keep the label for screen readers only. */
  isLabelHidden?: boolean;
  helper?: ReactNode;
  error?: ReactNode;
  isDisabled?: boolean;
};

export const Input = forwardRef<HTMLInputElement, Props>(function Input(
  { label, isLabelHidden, helper, error, isDisabled, className, id, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const noteId = inputId + "-note";
  return (
    <div className={[styles.field, className].filter(Boolean).join(" ")}>
      {label && (
        <label htmlFor={inputId} className={isLabelHidden ? styles.hidden : styles.label}>
          {label}
        </label>
      )}
      <input
        ref={ref}
        id={inputId}
        disabled={isDisabled}
        aria-invalid={!!error || undefined}
        aria-describedby={error || helper ? noteId : undefined}
        className={styles.input}
        {...rest}
      />
      {(error || helper) && (
        <p id={noteId} className={error ? styles.error : styles.helper}>
          {error ?? helper}
        </p>
      )}
    </div>
  );
});
