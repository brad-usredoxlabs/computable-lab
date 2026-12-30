if example:
    rng = np.random.default_rng(19)
    df = pd.DataFrame({"Channel A":rng.normal(100,20,500),"Channel B":rng.normal(150,30,500),"_source":"Demo"})
long = field("value") and field("channelId")
if long:
    if options.get("x") or options.get("y"):
        raise ValueError("Long rows lack paired event IDs. Use a wide event table for scatter plots.")
    if options.get("channel"):
        df = df[df[field("channelId")].astype(str)==options["channel"]].copy()
    cols = [field("value")]
else:
    if options.get("channel"):
        raise ValueError("Use x and y for a wide table.")
    cols = [c for c in df.columns if c.lower() not in ["_source","event","id","time","sample","well","eventid",options.get("group","").lower()] and numeric(c).notna().any()]
    if not cols:
        raise ValueError("No numeric channel columns found.")
    first = field(cols[0],option="x")
    second = field(option="y") or next((c for c in cols if c!=first),None)
    if second==first:
        raise ValueError("Choose distinct x and y channels.")
    cols = [first]+([second] if second else [])
fig, scatter, summary = go.Figure(), go.Figure(), []
series = {col:numeric(col) for col in cols}
if any(values.notna().sum()==0 for values in series.values()):
    raise ValueError("No finite values for the selected channel.")
for label, idx in groups(field("sample","well",option="group"),field("channelId"),field("metric"),field("unit")):
    for col in cols:
        vals = series[col].loc[idx].dropna()
        summary.append({"group":label,"column":col,**describe(vals),"missing or invalid":len(idx)-len(vals)})
        if len(summary)<=16 and len(vals):
            counts, edges = np.histogram(vals,bins=40)
            fig.add_scatter(x=(edges[1:]+edges[:-1])/2,y=counts,mode="lines",name=label+" · "+col)
    if len(cols)==2 and len(summary)<=16:
        paired = pd.DataFrame(series).loc[idx].dropna()
        if len(paired):
            shown = paired.sample(n=3000,random_state=0) if len(paired)>3000 else paired
            scatter.add_scatter(x=shown[cols[0]],y=shown[cols[1]],mode="markers",name=label)
            summary[-1]["paired rows"] = len(paired)
            summary[-1]["plotted pairs"] = len(shown)
finish(summary,"Channel summaries")
if scatter.data:
    scatter.update_layout(title=heading("Paired events · up to 3,000 per group"),xaxis_title=cols[0],yaxis_title=cols[1])
    scatter.show()
if fig.data:
    fig.update_layout(title=heading("Channel distributions"),xaxis_title="Bin center",yaxis_title="Rows per bin")
    fig.show()
print("Summaries use all finite values. No compensation or gating applied.")
