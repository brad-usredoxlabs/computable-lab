export interface PaperPage {
  pageNumber: number;
  text: string;
}
export interface PaperRange {
  label: string;
  page: number;
  firstLine: number;
  startColumn: number;
  lastLine: number;
  endColumn: number;
}
export interface PaperSelection extends PaperRange {
  excerptHash: string;
}
