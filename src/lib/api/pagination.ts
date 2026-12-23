export interface PaginationParams {
  page: number;
  pageSize: number;
  from: number;
  to: number;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number | null;
  hasMore: boolean;
  totalPages: number | null;
}

export function parsePagination(
  url: URL,
  options?: { defaultPageSize?: number; maxPageSize?: number }
): PaginationParams {
  const defaultPageSize = options?.defaultPageSize ?? 50;
  const maxPageSize = options?.maxPageSize ?? 100;
  const rawPage = Number(url.searchParams.get("page") || "1");
  const rawPageSize = Number(
    url.searchParams.get("pageSize") || String(defaultPageSize)
  );
  const page =
    Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(maxPageSize, Math.floor(rawPageSize))
      : defaultPageSize;
  const from = (page - 1) * pageSize;
  return { page, pageSize, from, to: from + pageSize - 1 };
}

export function buildPaginationMeta(params: {
  page: number;
  pageSize: number;
  total: number | null;
  rowCount: number;
}): PaginationMeta {
  const total = params.total;
  const hasMore =
    total !== null
      ? params.page * params.pageSize < total
      : params.rowCount >= params.pageSize;
  return {
    page: params.page,
    pageSize: params.pageSize,
    total,
    hasMore,
    totalPages: total !== null ? Math.ceil(total / params.pageSize) : null,
  };
}
