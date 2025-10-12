function resolveCompanyId(object: any): string | null {
  const meta =
    object?.metadata?.companyId ||
    object?.metadata?.companyID ||
    object?.metadata?.company_id;
  if (meta) return String(meta);
  const name: string = object?.name || "";
  const m = name.match(/(?:^|\/)companies\/([^/]+)\//i);
  return m?.[1] || null;
}

export default resolveCompanyId;
