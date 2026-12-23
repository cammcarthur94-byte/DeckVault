import {
  createRequestId,
  normalizeRequestId,
} from "@/lib/monitoring/logger";

export const REQUEST_ID_HEADER = "x-request-id";

export function resolveRequestId(request: Pick<Request, "headers">): string {
  return (
    normalizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ??
    createRequestId()
  );
}

export function withRequestId(
  response: Response,
  requestId: string
): Response {
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}
