declare module 'plotly.js-basic-dist-min' {
  const Plotly: {
    newPlot(node: HTMLElement, traces: unknown[], layout: object, config: object): Promise<void>
    purge(node: HTMLElement): void
    toImage(node: HTMLElement, options: object): Promise<string>
    Plots: { resize(node: HTMLElement): void }
  }
  export default Plotly
}
