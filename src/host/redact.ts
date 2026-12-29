import type { Run, RunStep } from '../shared/entities.js'
import {
  SENSITIVE_HEADERS,
  isSensitiveFieldName,
  redactExtracted,
  redactHeaders,
  redactText,
  redactUnknown,
} from '../shared/redact.js'

export {
  SENSITIVE_HEADERS,
  isSensitiveFieldName,
  redactExtracted,
  redactHeaders,
  redactText,
  redactUnknown,
}

export function redactAssertions<T extends { expected?: unknown; actual?: unknown; message: string }>(
  assertions: T[],
  secrets: string[] = [],
): T[] {
  return assertions.map((assertion) => ({
    ...assertion,
    expected: redactUnknown(assertion.expected, secrets),
    actual: redactUnknown(assertion.actual, secrets),
    message: redactText(assertion.message, secrets) ?? assertion.message,
  }))
}

export function redactRunSteps(steps: RunStep[], secrets: string[] = []): RunStep[] {
  return steps.map((step) => ({
    ...step,
    error: redactText(step.error, secrets),
    ...(step.errorDetail ? { errorDetail: redactText(step.errorDetail, secrets) } : {}),
    assertions: redactAssertions(step.assertions ?? [], secrets),
    extracted: redactExtracted(step.extracted ?? {}, secrets),
    ...(step.request
      ? {
          request: {
            method: step.request.method,
            url: redactText(step.request.url, secrets) ?? step.request.url,
            headers: redactHeaders(step.request.headers ?? {}, secrets),
            body: redactText(step.request.body ?? null, secrets),
          },
        }
      : {}),
    ...(step.response
      ? {
          response: {
            status: step.response.status,
            headers: redactHeaders(step.response.headers ?? {}, secrets),
            bodyPreview: redactText(step.response.bodyPreview ?? '', secrets) ?? '',
          },
        }
      : {}),
  }))
}

export function sanitizeRun(run: Run, secrets: string[] = []): Run {
  const perf = run.perf
    ? {
        ...run.perf,
        errors: Object.fromEntries(
          Object.entries(run.perf.errors ?? {}).map(([k, count]) => [redactText(k, secrets) ?? k, count]),
        ),
      }
    : undefined
  return {
    ...run,
    request: {
      ...run.request,
      url: redactText(run.request.url, secrets) ?? run.request.url,
      headers: redactHeaders(run.request.headers ?? {}, secrets),
      body: redactText(run.request.body ?? null, secrets),
    },
    response: run.response
      ? {
          ...run.response,
          bodyPreview: redactText(run.response.bodyPreview ?? '', secrets) ?? '',
        }
      : null,
    assertions: redactAssertions(run.assertions ?? [], secrets),
    extracted: redactExtracted(run.extracted ?? {}, secrets),
    steps: redactRunSteps(run.steps ?? [], secrets),
    error: redactText(run.error, secrets),
    ...(run.errorDetail ? { errorDetail: redactText(run.errorDetail, secrets) } : {}),
    ...(perf ? { perf } : {}),
  }
}
