if example:
    df = pd.DataFrame({"m/z":[51,62,74,89,97,125], "intensity":[3,45,22,70,12,32], "_source":"Demo"})
mass = field("m/z","mz","mass-to-charge")
time = field("timeMin","retention time","rt","time")
if mass and time and not options.get("x"):
    raise ValueError("Both mass and time columns exist. Specify x and a grouping column for separate scans or traces.")
x = field("m/z","mz","mass-to-charge","timeMin","retention time","rt","time",option="x",required=True)
y = field("intensity","abundance","signal","value",option="y",required=True)
if x == y:
    raise ValueError("Choose distinct coordinate and signal columns.")
spectrum = x == mass
if mass and time and not options.get("group"):
    raise ValueError("Specify group to keep separate scans or traces distinct.")
coord, signal = numeric(x), numeric(y)
if coord.isna().any() or signal.isna().any():
    raise ValueError("Non-numeric or missing coordinate or intensity. Inspect the input table.")
if spectrum and (coord <= 0).any():
    raise ValueError("m/z must be positive.")
fig, summary, top = go.Figure(), [], []
dense = len(df) > (6000 if spectrum else 18000)
if dense:
    canvas, ax = plt.subplots(figsize=(10, 5))
for label, idx in groups(field("sample","scan","spectrum",option="group"),field("channelId"),field("metric"),field("unit")):
    pairs = pd.DataFrame({"coordinate":coord.loc[idx],"signal":signal.loc[idx]}).sort_values("coordinate")
    if pairs.coordinate.duplicated().any():
        raise ValueError("Repeated coordinates in one series. Supply a group column to separate scans.")
    strongest = pairs.nlargest(10,"signal")
    summary.append({"series":label,"points":len(pairs),"maximum":strongest.signal.iloc[0],
                    "coordinate at maximum":strongest.coordinate.iloc[0],"minimum":pairs.signal.min()})
    top.append(strongest.assign(series=label))
    if len(summary)<=16:
        if dense:
            if spectrum:
                ax.vlines(pairs.coordinate, 0, pairs.signal, linewidth=0.65, rasterized=True, label=label)
            else:
                ax.plot(pairs.coordinate, pairs.signal, linewidth=1, rasterized=True, label=label)
        elif spectrum:
            # Stick spectrum in true numeric m/z coordinates.
            axis = np.repeat(pairs.coordinate.to_numpy(), 3).astype(object)
            axis[2::3] = None
            heights = np.zeros(len(axis),dtype=object)
            heights[1::3] = pairs.signal
            heights[2::3] = None
            fig.add_scatter(x=axis,y=heights,name=label,mode="lines")
        else:
            fig.add_scatter(x=pairs.coordinate,y=pairs.signal,name=label,mode="lines+markers")
finish(summary, "Signal series")
table(pd.concat(top, ignore_index=True),"Highest observed points per series")
fig.update_layout(title=heading("Mass spectrum" if spectrum else "Signal trace"),
                  xaxis_title="Time (min)" if x=="timeMin" else x,yaxis_title=y)
if dense:
    ax.set(title=fig.layout.title.text, xlabel=fig.layout.xaxis.title.text, ylabel=y)
    ax.legend(fontsize="small")
    print("Static plot used for dense data. All points included for plotted series.")
else:
    fig.show()
print("Observed points only. No peak picking or compound identification.")
