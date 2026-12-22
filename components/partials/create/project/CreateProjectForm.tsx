import { ProjectType } from "components/types";
import { useProjectCRUD } from "hooks/useProjectCRUD";
import { useRouter } from "next/router";
import { createContext, useContext, useEffect, useRef, useState } from "react";

// Steps
import { contributorsStepDefaultValues, ContributorsStepValues } from "./steps/ContributorsStep.schema";
import { declarationsStepDefaultValues, DeclarationsStepValues } from "./steps/DeclarationsStep.schema";
import { imagesStepDefaultValues, ImagesStepValues } from "./steps/ImagesStep.schema";
import { licenseStepDefaultValues, LicenseStepValues } from "./steps/LicenseStep.schema";
import { linkDesignStepDefaultValues, LinkDesignStepValues } from "./steps/LinkDesignStep.schema";
import { locationStepDefaultValues, LocationStepSchemaContext, LocationStepValues } from "./steps/LocationStep.schema";
import { mainStepDefaultValues, MainStepValues } from "./steps/MainStep.schema";
import { modelFilesStepDefaultValues, ModelFilesStepValues } from "./steps/ModelFilesStep.schema";
import { relationsStepDefaultValues, RelationsStepValues } from "./steps/RelationsStep.schema";

import { createProjectSchema } from "./CreateProjectForm.schema";

// Partials
import { FormColumns } from "../FormShell";
import CreateProjectFields, { CreateProjectHeader } from "./parts/CreateProjectFields";
import CreateProjectNav from "./parts/CreateProjectNav";
import CreateProjectSubmit from "./parts/CreateProjectSubmit";

// Components
import LoadingOverlay from "components/LoadingOverlay";

// Form
import { Banner, Spinner } from "@bbtgnn/polaris-interfacer";
import type { ProjectCreationOutcome } from "lib/projectCreation";
import ProjectCreationResult from "./ProjectCreationResult";
import { useTranslation } from "next-i18next";
import { yupResolver } from "@hookform/resolvers/yup";
import { useAuth } from "hooks/useAuth";
import { useDrafts } from "hooks/useFormSaveDraft";
import useYupLocaleObject from "hooks/useYupLocaleObject";
import { FormProvider, useForm } from "react-hook-form";
import * as yup from "yup";

import { machinesStepDefaultValues, MachinesStepValues } from "./steps/MachinesStep.schema";
import { materialsStepDefaultValues, MaterialsStepValues } from "./steps/MaterialsStep.schema";
import { powerRequirementsStepDefaultValues, PowerRequirementsStepValues } from "./steps/PowerRequirementsStep.schema";
import { productFiltersStepDefaultValues, ProductFiltersStepValues } from "./steps/ProductFiltersStep.schema";
import { serviceFiltersStepDefaultValues, ServiceFiltersStepValues } from "./steps/ServiceFiltersStep.schema";

export interface Props {
  projectType: ProjectType;
}

export const ProjectTypeContext = createContext<ProjectType | null>(null);
export const useProjectType = () => {
  const ctx = useContext(ProjectTypeContext);
  if (!ctx) throw new Error("useProjectType must be used within ProjectTypeContext");
  return ctx;
};

//

export interface CreateProjectValues {
  main: MainStepValues;
  productFilters: ProductFiltersStepValues;
  serviceFilters: ServiceFiltersStepValues;
  linkedDesign: LinkDesignStepValues;
  location: LocationStepValues;
  images: ImagesStepValues;
  modelFiles: ModelFilesStepValues;
  declarations: DeclarationsStepValues;
  contributors: ContributorsStepValues;
  relations: RelationsStepValues;
  licenses: LicenseStepValues;
  machines: MachinesStepValues;
  materials: MaterialsStepValues;
  power: PowerRequirementsStepValues;
}

export const createProjectDefaultValues: CreateProjectValues = {
  main: mainStepDefaultValues,
  productFilters: productFiltersStepDefaultValues,
  serviceFilters: serviceFiltersStepDefaultValues,
  linkedDesign: linkDesignStepDefaultValues,
  location: locationStepDefaultValues,
  images: imagesStepDefaultValues,
  modelFiles: modelFilesStepDefaultValues,
  declarations: declarationsStepDefaultValues,
  contributors: contributorsStepDefaultValues,
  relations: relationsStepDefaultValues,
  licenses: licenseStepDefaultValues,
  machines: machinesStepDefaultValues,
  materials: materialsStepDefaultValues,
  power: powerRequirementsStepDefaultValues,
};

export { createProjectSchema };

export type CreateProjectSchemaContext = LocationStepSchemaContext;

//

export default function CreateProjectForm(props: Props) {
  const { projectType } = props;
  const { handleProjectCreation, handleMachineCreation, error: createProjectError } = useProjectCRUD();
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState<Extract<ProjectCreationOutcome, { kind: "created" }>>();
  const submitting = useRef(false);
  const { t: tc } = useTranslation("common");
  const router = useRouter();
  const yupLocaleObject = useYupLocaleObject();
  yup.setLocale(yupLocaleObject);

  const { draft_id } = router.query;
  const { user } = useAuth();
  const { draft } = useDrafts(Number(draft_id));
  const [storedValues, setStoredValues] = useState<CreateProjectValues | undefined>(undefined);

  const locationStepDefaultUserValues: LocationStepValues | undefined = user?.primaryLocation
    ? {
        locationName: user.primaryLocation.name,
        locationData: {
          address: user.primaryLocation.mappableAddress!,
          lat: user.primaryLocation.lat,
          lng: user.primaryLocation.long,
        },
        remote: false,
      }
    : locationStepDefaultValues;

  const createProjectDefaultValues: CreateProjectValues = {
    main: mainStepDefaultValues,
    productFilters: productFiltersStepDefaultValues,
    serviceFilters: serviceFiltersStepDefaultValues,
    linkedDesign: linkDesignStepDefaultValues,
    location: locationStepDefaultUserValues,
    images: imagesStepDefaultValues,
    modelFiles: modelFilesStepDefaultValues,
    declarations: declarationsStepDefaultValues,
    contributors: contributorsStepDefaultValues,
    relations: relationsStepDefaultValues,
    licenses: licenseStepDefaultValues,
    machines: machinesStepDefaultValues,
    materials: materialsStepDefaultValues,
    power: powerRequirementsStepDefaultValues,
  };

  useEffect(() => {
    if (draft_id && !storedValues && draft) {
      setStoredValues(draft?.project);
    }
  }, [draft_id, draft, storedValues]);

  const formMethods = useForm<CreateProjectValues, CreateProjectSchemaContext>({
    mode: "all",
    resolver: yupResolver(createProjectSchema()),
    defaultValues: storedValues || createProjectDefaultValues,
    context: {
      projectType,
      isEdit: false,
    },
  });

  const { reset, formState, trigger } = formMethods;
  const { isDirty, isSubmitting } = formState;

  useEffect(() => {
    if (storedValues && !isSubmitting && !isDirty) {
      reset(storedValues);
      trigger();
    }
  }, [storedValues, isSubmitting, isDirty, reset, trigger]);

  const { handleSubmit } = formMethods;

  async function onSubmit(values: CreateProjectValues) {
    // One creation per submit: a second click while one is running does nothing.
    if (submitting.current) return;
    submitting.current = true;
    setLoading(true);
    try {
      // For MACHINE type, create a machine resource instead of a project
      if (projectType === ProjectType.MACHINE) {
        const machineID = await handleMachineCreation(values);
        if (machineID) await router.replace(`/project/${machineID}?created=true`);
        return;
      }

      const outcome = await handleProjectCreation(values, projectType);
      if (outcome?.kind !== "created") return; // the error is shown above the form
      if (outcome.failed.length || outcome.skipped.length) setCreated(outcome);
      else await router.replace(`/project/${outcome.projectId}?created=true`);
    } finally {
      submitting.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    if (projectType == ProjectType.DESIGN) return;
    const field = document.getElementById("main.title");
    field?.focus();
  }, [projectType]);

  if (!storedValues && draft_id) return <Spinner />;
  if (created) return <ProjectCreationResult result={created} />;

  return (
    <FormProvider {...formMethods}>
      <ProjectTypeContext.Provider value={projectType}>
        <form onSubmit={handleSubmit(onSubmit)}>
          <CreateProjectHeader projectType={projectType} />

          <FormColumns numbered nav={<CreateProjectNav projectType={projectType} />}>
            {createProjectError && (
              <Banner
                status="critical"
                title={tc("common:projectCreation.errorTitle", { nsSeparator: ":", keySeparator: "." })}
              >
                <p role="alert">{createProjectError}</p>
              </Banner>
            )}
            <CreateProjectFields projectType={projectType} onSubmit={onSubmit} />
            <CreateProjectSubmit />
          </FormColumns>
        </form>

        {loading && <LoadingOverlay />}
      </ProjectTypeContext.Provider>
    </FormProvider>
  );
}
