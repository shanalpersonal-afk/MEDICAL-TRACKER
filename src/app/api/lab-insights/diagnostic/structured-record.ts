import { inferDiagnosticSpecialty, mergeDiagnosticMeasurements, type DiagnosticReport } from "./diagnostic-report";

// Keep the original wording for the headline, including any uncertainty.
function diagnosticHeadline(report: DiagnosticReport) {
  const summary = report.impression || report.keyFindings[0];
  if (!summary) return report.reportType;
  const text = summary.replace(/\s+/g, " ").trim();
  if (/^(normal(?: study| examination| scan| ecg| echocardiogram)?|unremarkable(?: study| examination)?|no abnormality detected)[.!]?$/i.test(text)) {
    return "Normal study";
  }
  if (text.length <= 180) return text;
  return text.slice(0, 179).replace(/\s+\S*$/, "") + "…";
}

// Scans store the reviewed examination in structuredData. The existing notes
// still provide the original format for the timeline and older clients.
export function buildStructuredDiagnosticFields(report: DiagnosticReport) {
  const specialty = report.specialty ?? inferDiagnosticSpecialty(report);
  const facilityName = report.facilityName || null;
  return {
    facilityName,
    specialty,
    diagnosis: diagnosticHeadline(report),
    structuredData: {
      reportType: report.reportType,
      facilityName,
      specialty,
      keyFindings: report.keyFindings,
      impression: report.impression,
      measurements: mergeDiagnosticMeasurements(report.measurements),
    },
  };
}
