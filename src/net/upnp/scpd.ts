import { child, children, childText, parseXml, textOf } from './xml';

/** What a service description says it can do. An empty `actions` = unreadable: assume nothing is missing. */
export interface Scpd {
  actions: Set<string>;
  allowed(variable: string): string[];
  range(variable: string): { min: number; max: number } | undefined;
}

export function parseScpd(xml: string): Scpd {
  const root = child(parseXml(xml) ?? undefined, 'scpd');
  const variables = new Map(
    children(child(root, 'serviceStateTable'), 'stateVariable').map((v) => [childText(v, 'name'), v] as const),
  );
  return {
    actions: new Set(children(child(root, 'actionList'), 'action').map((a) => childText(a, 'name')).filter(Boolean)),
    allowed: (name) => children(child(variables.get(name), 'allowedValueList'), 'allowedValue').map(textOf).filter(Boolean),
    range(name) {
      const r = child(variables.get(name), 'allowedValueRange');
      const min = Number(childText(r, 'minimum') || NaN);
      const max = Number(childText(r, 'maximum') || NaN);
      return Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : undefined;
    },
  };
}
