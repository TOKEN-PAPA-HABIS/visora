import { wcagContrast } from "culori";

/**
 * WCAG asks this of normal text, and so does the **Brand check**: a **Brand kit** whose headings are
 * below it could never pass.
 */
export const MIN_TEXT_CONTRAST = 4.5;

export const isReadable = (text: string, background: string) =>
  wcagContrast(text, background) >= MIN_TEXT_CONTRAST;
