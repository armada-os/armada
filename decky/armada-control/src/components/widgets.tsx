import { ButtonItem, DialogButton, DialogButtonPrimary, DropdownItem, Field, Focusable, PanelSection, PanelSectionRow, SliderField, TextField, ToggleField, gamepadDialogClasses } from "@decky/ui";
import type { ComponentType, ReactNode } from "react";
import type { ButtonItemProps, DialogButtonProps, FieldProps, SliderFieldProps, TextFieldProps } from "@decky/ui";
import type { DropdownChoice } from "../types";
import { t } from "../i18n";
import { tabIcons } from "../icons";

type Option = string | DropdownChoice;
type Separator = "standard" | "thick" | "none";

export function ControlRow({ children }: { children: ReactNode }) {
  return <PanelSectionRow>{children}</PanelSectionRow>;
}

export function ReadOnlyRow({ label, description, bottomSeparator = "standard" }: Pick<FieldProps, "label" | "description" | "bottomSeparator">) {
  return <ControlRow><Field label={label} description={description} focusable highlightOnFocus bottomSeparator={bottomSeparator} /></ControlRow>;
}

export function SupportingText({ children, className = "", focusable = false, compact = false }: {
  children: ReactNode;
  className?: string;
  focusable?: boolean;
  compact?: boolean;
}) {
  return <Field className={["armada-supporting-text", className].filter(Boolean).join(" ")} description={children} bottomSeparator="none" padding={compact ? "compact" : undefined} focusable={focusable} highlightOnFocus={focusable} />;
}

export function SectionDescription({ children }: { children: ReactNode }) {
  return <SupportingText className="armada-section-description">{children}</SupportingText>;
}

export function Subsection({ title, children }: { title: ReactNode; children: ReactNode }) {
  return <><div className="armada-subheader" role="heading" aria-level={3}>{title}</div>{children}</>;
}

export function NoticeSection({ children }: { children: ReactNode }) {
  return <PanelSection><ControlRow>
    <Field className="armada-notice" description={<span className="armada-notice-text">{tabIcons.About}{children}</span>} bottomSeparator="none" focusable highlightOnFocus />
  </ControlRow></PanelSection>;
}

export function LabelWithBadge({ children, badge, inline }: { children: ReactNode; badge: ReactNode; inline?: boolean }) {
  return <span className="armada-label-with-badge" data-inline={inline || undefined}>
    <span className="armada-label-with-badge-text">{children}</span>
    <span className="armada-label-badge">{badge}</span>
  </span>;
}

export function ButtonRow({ children, variant = "secondary", bottomSeparator = "standard", ...props }: ButtonItemProps & { variant?: "primary" | "secondary" }) {
  if (variant === "primary") {
    const { layout, onClick, disabled, ...fieldProps } = props;
    return <ControlRow><Field {...fieldProps} childrenLayout={layout} childrenContainerWidth={props.childrenContainerWidth || "max"} bottomSeparator={bottomSeparator} disabled={disabled}>
      <DialogButtonPrimary disabled={disabled} onClick={onClick}>{children}</DialogButtonPrimary>
    </Field></ControlRow>;
  }
  return <ControlRow><ButtonItem {...props} bottomSeparator={bottomSeparator}>{children}</ButtonItem></ControlRow>;
}

export function CompactButton({ className = "", ...props }: DialogButtonProps) {
  return <DialogButton {...props} className={`${gamepadDialogClasses.NoMinWidth} armada-compact-button ${className}`} />;
}

export function SelectEdit({ label, description, value, options, onChange, disabled, placeholder, bottomSeparator = "standard" }: {
  label?: ReactNode;
  description?: ReactNode;
  value: any;
  options: Option[];
  onChange: (data: any) => void;
  disabled?: boolean;
  placeholder?: string;
  bottomSeparator?: Separator;
}) {
  const rgOptions = options.map((option) => (typeof option === "string" ? { data: option, label: option } : option));
  return <ControlRow>
    <DropdownItem
      label={label}
      description={description}
      bottomSeparator={bottomSeparator}
      layout="below"
      disabled={disabled}
      strDefaultLabel={placeholder}
      selectedOption={value}
      rgOptions={rgOptions}
      onChange={(option) => onChange(option.data)}
    />
  </ControlRow>;
}

export function TextEdit({ label, description, value, onChange, disabled, compact = false, bottomSeparator = "standard", ...inputProps }: Omit<TextFieldProps, "label" | "description" | "onChange" | "value"> & {
  label: string;
  description?: ReactNode;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  bottomSeparator?: Separator;
}) {
  const field = <Field label={label} description={description} childrenLayout="below"
    bottomSeparator={compact ? "none" : bottomSeparator} padding={compact ? "none" : undefined}
    spacingBetweenLabelAndChild={compact ? "none" : undefined} disabled={disabled}>
    <TextField {...inputProps} aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
  </Field>;
  return compact ? field : <ControlRow>{field}</ControlRow>;
}

const SearchTextField = TextField as ComponentType<TextFieldProps & { placeholder?: string }>;

type SearchProps = { label: string; value: string; onChange: (value: string) => void };

export function SearchInput({ label, value, onChange }: SearchProps) {
  return <Focusable noFocusRing onSecondaryActionDescription={value ? t("gameLibrary.clear") : undefined} onSecondaryButton={value ? (event) => {
    event.preventDefault();
    event.stopPropagation();
    onChange("");
  } : undefined}>
    <SearchTextField aria-label={label} placeholder={label} value={value} bShowClearAction onChange={(event) => onChange(event.target.value)} />
  </Focusable>;
}

export function SearchEdit(props: SearchProps) {
  return <ControlRow><Field bottomSeparator="standard" childrenLayout="below"><SearchInput {...props} /></Field></ControlRow>;
}

export function ToggleRow({ label, value, onChange, disabled, description, bottomSeparator = "standard" }: {
  label: ReactNode;
  value: any;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  description?: ReactNode;
  bottomSeparator?: Separator;
}) {
  return <ControlRow>
    <ToggleField label={label} description={description} checked={!!value} disabled={disabled} onChange={onChange} bottomSeparator={bottomSeparator} />
  </ControlRow>;
}

export function FormattedSliderField({ label, value, showValue = true, renderValue, ...props }: SliderFieldProps & {
  renderValue?: (value: number) => string;
}) {
  return <SliderField
    {...props}
    label={showValue && renderValue ? <span className="armada-slider-label">
      <span>{label}</span>
      <span className="armada-slider-value">{renderValue(value)}</span>
    </span> : label}
    value={value}
    showValue={showValue && !renderValue}
  />;
}

export function SliderEdit({ label, description, value, min, max, step, onChange, format, disabled, renderValue, showValue = true, wrapperClassName, bottomSeparator = "standard" }: {
  label: ReactNode;
  description?: ReactNode;
  value: any;
  min: number;
  max: number;
  step: number;
  onChange: (value: any) => void;
  format?: (value: number) => any;
  disabled?: boolean;
  showValue?: boolean;
  renderValue?: (value: number) => string;
  wrapperClassName?: string;
  bottomSeparator?: Separator;
}) {
  const numeric = Number(value);
  const sliderValue = Number.isFinite(numeric) ? numeric : min;
  return <ControlRow>
    <FormattedSliderField
      className={wrapperClassName}
      bottomSeparator={bottomSeparator}
      label={label}
      renderValue={renderValue}
      description={description}
      childrenContainerWidth="max"
      value={sliderValue}
      min={min}
      max={max}
      step={step}
      showValue={showValue}
      disabled={disabled}
      onChange={(next) => onChange(format ? format(next) : next)}
    />
  </ControlRow>;
}
