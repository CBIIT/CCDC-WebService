const config = require("../Config");

const clinicalFields = [
  "case_age", "case_age_at_diagnosis", "case_age_at_trial", "case_disease_diagnosis",
  "case_ethnicity", "case_gender", "case_proband", "case_race", "case_sex",
  "case_sex_at_birth", "case_treatment_administered", "case_treatment_outcome",
  "case_tumor_site", "donor_age", "donor_disease", "donor_disease_diagnosis", "donor_sex",
  "project_anatomic_site", "project_anatomic_site_studied", "project_cancer_studied",
  "sample_analyte_type", "sample_anatomic_site", "sample_assay_method", "sample_composition_type",
  "sample_repository_name", "sample_is_cell_line", "sample_is_normal", "sample_is_xenograft"
];
const datasetFields = [
  "dataset_id", "dataset_name", "desc", "data_resource_id", "data_resource_name",
  "primary_dataset_scope", "published_in", "program_name", "project_name", "case_id", "sample_id",
  ...clinicalFields, "projects", "additional"
];
const resourceFields = [
  "data_resource_id", "resource_name", "description", "resource_type", "data_content_type",
  "resource_uri", "data_update_date", "datasets_total"
];
const pick = (source, fields) => Object.fromEntries(fields.filter((key) => source[key] !== undefined)
  .map((key) => [key, source[key]]));
const snippets = (hit) => {
  const highlight = hit.highlight || {};
  return highlight.content || highlight.description || highlight.title ||
    (hit._source.description ? [hit._source.description] : []);
};

module.exports = [
  {
    type: "dataset", alias: config.indexDS,
    searchFields: [
      "dataset_id_gs", "dataset_name_gs", "description_gs", "data_resource_name_gs",
      "primary_dataset_scope_gs", "published_in_gs", "program_name_gs", "project_name_gs",
      ...clinicalFields.filter((field) => !["donor_disease", "project_anatomic_site_studied"].includes(field)).map((field) => `${field}_gs`), "projects_gs", "additional_gs"
    ],
    sort: [{"dataset_name.raw": "asc"}, {dataset_id: "asc"}],
    sourceFields: datasetFields,
    mapHit: (hit) => ({...pick(hit._source, datasetFields), type: "dataset",
      id: hit._source.dataset_id, title: hit._source.dataset_name, description: hit._source.desc,
      link: `/dataset/${encodeURIComponent(hit._source.dataset_id)}`})
  },
  {
    type: "resource", alias: config.indexDR,
    searchFields: ["data_resource_id_gs", "resource_name_gs", "description_gs", "resource_type_gs", "data_content_type_gs"],
    sort: [{resource_name: "asc"}, {data_resource_id: "asc"}],
    sourceFields: resourceFields,
    mapHit: (hit) => ({...pick(hit._source, resourceFields), type: "resource",
      id: hit._source.data_resource_id, title: hit._source.resource_name,
      link: `/resource/${encodeURIComponent(hit._source.data_resource_id)}`})
  },
  {
    type: "about", alias: config.indexDoc,
    searchFields: ["title", "description", "content"],
    sort: [{"title.raw": "asc"}, {link: "asc"}],
    sourceFields: ["uid", "title", "description", "link"],
    mapHit: (hit) => ({type: "about", id: hit._source.uid || hit._source.link,
      title: hit._source.title, link: hit._source.link, page: hit._source.link,
      description: hit._source.description, text: snippets(hit)})
  }
];
