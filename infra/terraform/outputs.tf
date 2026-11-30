output "api_url" {
  value = google_cloud_run_v2_service.api.uri
}

output "artifact_repository" {
  description = "Settes som GitHub-variabelen GCP_ARTIFACT_REPO."
  value       = local.repository_path
}

output "workload_identity_provider" {
  description = "Settes som GitHub-variabelen GCP_WIF_PROVIDER."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deployer_service_account" {
  description = "Settes som GitHub-variabelen GCP_DEPLOYER_SA."
  value       = google_service_account.deployer.email
}

output "documents_bucket" {
  value = google_storage_bucket.documents.name
}

output "web_url" {
  value = google_cloud_run_v2_service.web.uri
}

output "dns_records" {
  description = "DNS-postene som skal legges inn hos domene.no. Tom liste betyr at Google ikke har laget dem ennå; kjør terraform refresh om et minutt."
  value = {
    for d, m in google_cloud_run_domain_mapping.custom : d => [
      for r in try(m.status[0].resource_records, []) : "${r.type}  ${r.name == "" ? "@" : r.name}  ${r.rrdata}"
    ]
  }
}
