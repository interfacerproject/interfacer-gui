import { TextField } from "@bbtgnn/polaris-interfacer";
import PTitleSubtitle from "components/polaris/PTitleSubtitle";
import { formSetValueOptions } from "lib/formSetValueOptions";
import { useTranslation } from "next-i18next";
import { useFormContext } from "react-hook-form";
import { CreateProjectValues } from "../CreateProjectForm";
import { productFiltersStepDefaultValues } from "./ProductFiltersStep.schema";

// Create only: how many units the owner holds when the product is created.
// Later the count changes by producing more (Start selling → "I made more units").
export default function ProductUnitsStep() {
  const { t } = useTranslation("createProjectProps");
  const { watch, setValue, formState } = useFormContext<CreateProjectValues>();
  const values = watch("productFilters") || productFiltersStepDefaultValues;
  const unitsError = formState.errors.productFilters?.units?.message;

  return (
    <div className="flex flex-col gap-6">
      <PTitleSubtitle
        title={t("Stock")}
        subtitle={t("How many pieces of this product you have now. You can add more later, when you make them.")}
      />
      <div className="max-w-[240px]">
        <TextField
          type="number"
          label={t("Units you hold")}
          value={values.units ?? "1"}
          onChange={value => setValue("productFilters.units", value, formSetValueOptions)}
          error={unitsError ? t("Enter a whole number from 1 to 10000") : undefined}
          autoComplete="off"
          min={1}
          max={10000}
          step={1}
          id="product-units"
        />
      </div>
    </div>
  );
}
