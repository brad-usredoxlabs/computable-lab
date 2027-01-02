// Authored CLL only. Bindings, derived values and permission decisions belong
// to a separate resolution snapshot. Offsets are half-open UTF-8 byte ranges.
export type Span = { start: number; end: number };
export type Located<T> = T & { span: Span };
export type Reference = Located<{ kind: 'reference'; form: 'key' | 'alias'; value: string }>;
export type Argument = Located<{ kind: 'argument'; name: string | null; value: Expression }>;
export type Call = Located<{ kind: 'call'; name: string; args: Argument[]; star?: true }>;
export type Expression =
  | Reference
  | Call
  | Located<
      | { kind: 'name' | 'unknown' | 'string' | 'decimal'; value: string }
      | { kind: 'quantity'; value: string; unit: string }
      | { kind: 'boolean'; value: boolean }
      | { kind: 'group'; value: Expression }
      | { kind: 'field'; object: Expression; name: string }
      | { kind: 'unary'; operator: '-' | 'NOT'; operand: Expression }
      | { kind: 'binary'; operator: string; left: Expression; right: Expression }
    >;
export type Requirement = Located<{
  kind: 'requirement';
  each: { name: string; collection: Expression } | null;
  predicate: Expression;
  at: Expression | null;
}>;
export type Select = Located<{
  kind: 'select';
  columns: Expression[];
  columnAliases?: (string | null)[];
  from: Expression;
  alias: string;
  joins: Located<{
    mode: 'INNER' | 'LEFT' | 'RIGHT' | 'FULL' | 'CROSS';
    source: Expression;
    alias: string;
    condition: Expression | string | null;
  }>[];
  asOf: Expression | null;
  where: Expression | null;
  groupBy?: Expression[];
  limit?: number;
  order: Located<{ value: Expression; direction: 'ASC' | 'DESC' | null }>[];
}>;
export type Literature = Located<{
  kind: 'literature';
  via?: string;
  action: 'SEARCH' | 'DESCRIBE' | 'INGEST';
  value: string;
  limit?: number;
}>;
export type MaterialSearch = Located<{
  kind: 'material-search';
  collection: 'concepts' | 'materials' | 'ontology' | 'vendors';
  value: string;
  limit?: number;
}>;
export type PricingQuery = Located<{
  kind: 'pricing';
  topic: 'OFFERS' | 'PRICES' | 'COSTS';
  id: string;
  asOf?: string;
  currency?: string;
  account?: string;
  quantity?: number;
  unit?: string;
  inventory?: 'current' | 'none';
}>;
export type Statement =
  | PricingQuery
  | MaterialSearch
  | Literature
  | Select
  | Located<{
      kind: 'update' | 'retire';
      anchor?: string;
      provisional: boolean;
      target: Located<{ name: string }>;
      record: Reference;
      expected: string;
      columns: Located<{ name: string }>[];
      values: Expression[];
      name: string | null;
      returning: Located<{ name: string }>[];
    }>
  | Located<{
      kind: 'insert';
      anchor?: string;
      provisional: boolean;
      target: Located<{ name: string }>;
      columns: Located<{ name: string }>[];
      values: Expression[];
      name: string | null;
      returning: Located<{ name: string }>[];
    }>
  | Located<
      | { kind: 'use'; project: Reference }
      | { kind: 'open'; surface: string; target: Reference | null }
      | { kind: 'view'; name: string; query: Select }
      | { kind: 'bind'; declaration: string; slot: string; value: Expression }
      | {
          kind: 'design';
          name: string;
          operation: Call;
          from: Expression | null;
          on: Expression | null;
          options: Argument[];
          requirements: Requirement[];
        }
      | {
          kind: 'inspect';
          command: 'SHOW' | 'DESCRIBE' | 'EXPLAIN';
          against?: string;
          criterion?: boolean;
          topic: string;
          offset?: number;
          version?: string;
          page?: number;
          number?: number;
          target: string | Reference | null;
        }
    >;
export type Document = Located<{
  kind: 'document';
  version: '0.1';
  statements: Statement[];
  comments: Located<{ text: string }>[];
}>;
export type Diagnostic = {
  code: string;
  message: string;
  span: Span;
  line: number;
  column: number;
  expected: string[];
};
