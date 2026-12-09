import { Button, type ButtonProps, type Frame, Switch, type SwitchProps, widthOf } from "tui";

// Editor shortcuts (notably Tab, Enter and Space) keep working after a mouse click.
// Use the painted label as-is, including any brackets or padding.
export function drawPointerButton(
  frame: Frame, x: number, y: number, props: ButtonProps & { id: string; label: string },
): number {
  const columns = widthOf(props.label, frame.cells.ambiguousWidth);
  Button.Root(frame, {
    ...props,
    focusable: false,
    glyphs: { buttonStart: "", buttonEnd: "" },
    spacing: { padding: 0 },
  }, button => Button.Content(button, { x, y, columns, rows: 1 }));
  return columns;
}

export function drawPointerSwitch(
  frame: Frame, x: number, y: number, props: SwitchProps & {
    id: string;
    checked: boolean;
    glyphs: { switchOn: string; switchOff: string };
  },
): number {
  const columns = widthOf(props.checked ? props.glyphs.switchOn : props.glyphs.switchOff, frame.cells.ambiguousWidth);
  Switch.Root(frame, { ...props, focusable: false }, control => Switch.Content(control, { x, y, columns, rows: 1 }));
  return columns;
}
