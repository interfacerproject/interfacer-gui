import { createContext } from "react";

/**
 * Set by the surface that draws a form section card (see FormSection). Inside
 * one, PTitleSubtitle grows the prototype's chrome — a tinted marker and the
 * rule that separates the header from the fields — while every other caller
 * keeps the plain stacked heading.
 *
 * Lives in its own module so FormShell and PTitleSubtitle can both reach it
 * without importing each other.
 */
export interface FormSectionStyle {
  /** Background of the marker beside a section heading, tinted per entity type. */
  accent: string;
  /**
   * The sections are the steps of one form: the marker shows the step number.
   * Otherwise (edit pages, profile) no marker is drawn, since an empty tinted
   * square reads as a missing icon.
   */
  numbered?: boolean;
}

export const FormSectionContext = createContext<FormSectionStyle | null>(null);

/** Set by FormColumns when its sections are numbered steps. */
export const NumberedSectionsContext = createContext(false);

/** Marker tints, one per entity the creation flows produce. */
export const formAccents = {
  design: "var(--ifr-green-bg)",
  product: "var(--ifr-type-product-bg)",
  service: "var(--ifr-type-service-bg)",
  dpp: "var(--ifr-type-dpp-bg)",
} as const;
