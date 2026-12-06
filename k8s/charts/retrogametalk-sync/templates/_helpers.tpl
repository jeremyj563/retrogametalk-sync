{{/*
Expand the name of the chart.
*/}}
{{- define "retrogametalk-sync.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Create a default fully qualified app name.
*/}}
{{- define "retrogametalk-sync.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "retrogametalk-sync.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Common labels
*/}}
{{- define "retrogametalk-sync.labels" -}}
helm.sh/chart: {{ include "retrogametalk-sync.chart" . }}
{{ include "retrogametalk-sync.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector labels
*/}}
{{- define "retrogametalk-sync.selectorLabels" -}}
app.kubernetes.io/name: {{ include "retrogametalk-sync.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{/*
Secret name for credentials
*/}}
{{- define "retrogametalk-sync.secretName" -}}
{{- if .Values.credentials.existingSecret }}
{{- .Values.credentials.existingSecret }}
{{- else }}
{{- printf "%s-credentials" (include "retrogametalk-sync.fullname" .) }}
{{- end }}
{{- end }}

{{/*
PVC name for persistent data
*/}}
{{- define "retrogametalk-sync.pvcName" -}}
{{- if .Values.persistence.existingClaim }}
{{- .Values.persistence.existingClaim }}
{{- else }}
{{- printf "%s-data" (include "retrogametalk-sync.fullname" .) }}
{{- end }}
{{- end }}

{{/*
Static PersistentVolume name for SMB ROM storage (cluster-scoped, namespace-qualified)
*/}}
{{- define "retrogametalk-sync.smbPvName" -}}
{{- if .Values.smb.pvName }}
{{- .Values.smb.pvName | trunc 253 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s-smb" .Release.Namespace (include "retrogametalk-sync.fullname" .) | trunc 253 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
PersistentVolumeClaim name for SMB ROM storage
*/}}
{{- define "retrogametalk-sync.smbPvcName" -}}
{{- if .Values.smb.existingClaim }}
{{- .Values.smb.existingClaim }}
{{- else }}
{{- printf "%s-smb-roms" (include "retrogametalk-sync.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
Secret name for SMB CSI nodeStageSecretRef
*/}}
{{- define "retrogametalk-sync.smbSecretName" -}}
{{- if .Values.smb.credentials.existingSecret }}
{{- .Values.smb.credentials.existingSecret }}
{{- else }}
{{- printf "%s-smb-credentials" (include "retrogametalk-sync.fullname" .) | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
Secret namespace for SMB CSI nodeStageSecretRef
*/}}
{{- define "retrogametalk-sync.smbSecretNamespace" -}}
{{- if .Values.smb.credentials.existingSecretNamespace }}
{{- .Values.smb.credentials.existingSecretNamespace }}
{{- else }}
{{- .Release.Namespace }}
{{- end }}
{{- end }}

{{/*
Returns "true" when SMB credentials are configured via existingSecret or inline username/password
*/}}
{{- define "retrogametalk-sync.smbHasCredentials" -}}
{{- if or .Values.smb.credentials.existingSecret .Values.smb.credentials.username .Values.smb.credentials.password -}}
true
{{- end -}}
{{- end }}

{{/*
Resolved CIFS/SMB UNC source path (combines smb.source with optional smb.subDir cleanly)
*/}}
{{- define "retrogametalk-sync.smbSource" -}}
{{- $base := .Values.smb.source | default "" | trimSuffix "/" -}}
{{- $sub := .Values.smb.subDir | default "" | trimAll "/" -}}
{{- if and $base $sub -}}
{{- printf "%s/%s" $base $sub -}}
{{- else -}}
{{- $base -}}
{{- end -}}
{{- end }}

{{/*
Unique CSI volumeHandle for static SMB PersistentVolume
*/}}
{{- define "retrogametalk-sync.smbVolumeHandle" -}}
{{- if .Values.smb.volumeHandle }}
{{- .Values.smb.volumeHandle }}
{{- else }}
{{- printf "%s#%s#smb-roms" .Release.Namespace (include "retrogametalk-sync.fullname" .) }}
{{- end }}
{{- end }}

{{/*
Resolved DOWNLOAD_DIR path.
When smb.enabled is true and scraper.downloadDir is empty or left at the default
persistence.mountPath (/run/repo), route downloads to smb.mountPath automatically.
Explicit custom scraper.downloadDir values are always preserved.
*/}}
{{- define "retrogametalk-sync.downloadDir" -}}
{{- $configured := .Values.scraper.downloadDir | default "" -}}
{{- $defaultMount := .Values.persistence.mountPath | default "/run/repo" -}}
{{- if and .Values.smb.enabled (or (eq $configured "") (eq $configured $defaultMount)) -}}
{{- .Values.smb.mountPath | default "/mnt/roms" -}}
{{- else -}}
{{- $configured | default $defaultMount -}}
{{- end -}}
{{- end }}

