type AnalyzeResultItem = {
  ruleId?: string;
  domainFullName: string;
  subdomain?: string;
  riskLevel: number;
  text?: string;
  hasDeception?: boolean;
};

function aggregateDomainMaxScores(
  results: AnalyzeResultItem[]
): Array<{ domainFullName: string; maxRisk: 1 | 2 | 3 | 4 }> {
  const map = new Map<string, number>();

  for (const r of results || []) {
    if (!r || !r.domainFullName) continue;

    // Нормализуем уровень риска в диапазон 1..4
    const lvl = Math.max(1, Math.min(4, r.riskLevel));

    const prev = map.get(r.domainFullName) ?? 1;
    map.set(r.domainFullName, Math.max(prev, lvl));
  }

  return Array.from(map.entries()).map(([domainFullName, maxRisk]) => ({
    domainFullName,
    maxRisk: maxRisk as 1 | 2 | 3 | 4,
  }));
}
