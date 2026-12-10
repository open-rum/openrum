{{- define "openrum.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- define "openrum.fullname" -}}
{{- if .Values.fullnameOverride }}{{ .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}{{ else }}{{ printf "%s-%s" .Release.Name (include "openrum.name" .) | trunc 63 | trimSuffix "-" }}{{ end }}
{{- end }}
{{- define "openrum.labels" -}}
app.kubernetes.io/name: {{ include "openrum.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" }}
{{- end }}
{{- define "openrum.selectorLabels" -}}
app.kubernetes.io/name: {{ include "openrum.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "openrum.publicBaseURL" -}}
{{- if .Values.config.publicBaseURL }}
{{- .Values.config.publicBaseURL }}
{{- else if and .Values.ingress.enabled .Values.ingress.host }}
{{- printf "https://%s" .Values.ingress.host }}
{{- else }}
{{- fail "config.publicBaseURL is required when ingress.enabled is false or ingress.host is empty" }}
{{- end }}
{{- end }}
{{- define "openrum.redisAddress" -}}
{{- if hasKey .Values.config "redisAddress" }}
{{- fail "config.redisAddress has moved: set redis.mode to \"external\" and redis.external.address to your Redis host:port, or remove it to use the bundled Redis." }}
{{- end }}
{{- if eq .Values.redis.mode "bundled" }}
{{- printf "%s-redis:6379" (include "openrum.fullname" .) }}
{{- else if eq .Values.redis.mode "external" }}
{{- required "redis.external.address is required when redis.mode is \"external\"" .Values.redis.external.address }}
{{- else }}
{{- fail (printf "redis.mode must be \"bundled\" or \"external\", got %q" .Values.redis.mode) }}
{{- end }}
{{- end }}
{{- /* Prints "true" when a HorizontalPodAutoscaler manages the named service. */}}
{{- define "openrum.autoscaled" -}}
{{- if and .root.Values.autoscaling.enabled (hasKey .root.Values.autoscaling.targets .name) }}true{{ end }}
{{- end }}
{{- /* The fewest replicas a service runs: the HPA floor when autoscaled. */}}
{{- define "openrum.minReplicas" -}}
{{- if include "openrum.autoscaled" . }}{{ int (index .root.Values.autoscaling.targets .name).minReplicas }}{{ else }}{{ int (index .root.Values.services .name).replicas }}{{ end }}
{{- end }}
{{- /* The most replicas a service can run: the HPA ceiling when autoscaled. */}}
{{- define "openrum.maxReplicas" -}}
{{- if include "openrum.autoscaled" . }}{{ int (index .root.Values.autoscaling.targets .name).maxReplicas }}{{ else }}{{ int (index .root.Values.services .name).replicas }}{{ end }}
{{- end }}
