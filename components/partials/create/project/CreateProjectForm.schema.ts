import { ProjectType } from "../../../types";
import * as yup from "yup";
import { contributorsStepSchema } from "./steps/ContributorsStep.schema";
import { imagesStepSchema } from "./steps/ImagesStep.schema";
import { licenseStepSchema } from "./steps/LicenseStep.schema";
import { linkDesignStepSchema } from "./steps/LinkDesignStep.schema";
import { machinesStepSchema } from "./steps/MachinesStep.schema";
import { linkRequiredFor, mainStepSchema, titleOnly } from "./steps/MainStep.schema";
import { materialsStepSchema } from "./steps/MaterialsStep.schema";
import { modelFilesStepSchema } from "./steps/ModelFilesStep.schema";
import { powerRequirementsStepSchema } from "./steps/PowerRequirementsStep.schema";
import { productFiltersStepSchema } from "./steps/ProductFiltersStep.schema";
import { relationsStepSchema } from "./steps/RelationsStep.schema";
import { serviceFiltersStepSchema } from "./steps/ServiceFiltersStep.schema";

// Validated with the context `{ projectType }`.
export const createProjectSchema = () =>
  yup.object({
    // Products and designs need a title only: no link, image, design source or
    // certifications at creation (they can be added from the edit pages).
    main: yup.object().when("$projectType", (projectType: ProjectType) => mainStepSchema(linkRequiredFor(projectType))),
    productFilters: productFiltersStepSchema(),
    serviceFilters: serviceFiltersStepSchema(),
    linkedDesign: linkDesignStepSchema(),
    location: yup.object(), //re add condition to make location required only for product
    // .when("$projectType", (projectType: ProjectType, schema) =>
    //   projectType == ProjectType.DESIGN ? schema : locationStepSchema
    // ),
    images: yup
      .array()
      .when("$projectType", (projectType: ProjectType, schema) =>
        titleOnly(projectType) ? schema : imagesStepSchema()
      ),
    modelFiles: modelFilesStepSchema(),
    declarations: yup.object(),
    contributors: contributorsStepSchema(),
    relations: relationsStepSchema(),
    licenses: licenseStepSchema(),
    machines: machinesStepSchema(),
    materials: materialsStepSchema(),
    power: powerRequirementsStepSchema(),
  });
