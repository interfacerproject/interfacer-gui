import { ProjectType } from "../../../../types";
import * as yup from "yup";

export interface MainStepValues {
  title: string;
  description: string;
  link: string;
  tags: Array<string>;
  bom?: string;
  complexity?: string;
}

export const mainStepDefaultValues: MainStepValues = {
  title: "",
  description: "",
  link: "",
  tags: [],
  bom: "",
  complexity: "",
};

/** Products and designs need a title only to be created; the rest is added later. */
export const titleOnly = (projectType?: ProjectType | null) =>
  projectType === ProjectType.PRODUCT || projectType === ProjectType.DESIGN;

// The link to the files stays required for services and machines.
export const linkRequiredFor = (projectType?: ProjectType | null) => !titleOnly(projectType);

export const mainStepSchema = (linkRequired = true) =>
  yup.object({
    title: yup.string().required(),
    link: linkRequired ? yup.string().url().required() : yup.string().url(),
    tags: yup.array().of(yup.string()),
    bom: yup.string().url().notRequired().default(""),
    complexity: yup.string().notRequired().default(""),
    description: yup
      .string()
      .test(
        "size-check",
        "Description length must be less than 6000 characters. If it's longer, please use the 'project data' field to reference it.",
        value => {
          if (value) return new Blob([value]).size < 6000;
          else return true;
        }
      ),
  });
