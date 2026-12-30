if example:
    df = pd.DataFrame({"well": ["A1","A2","A3","B1","B2","B3"], "target": ["A"]*3+["B"]*3,
                       "Cq": [21.2,21.4,21.1,24.2,"Undetermined",24.6], "_source":"Demo"})
well = field("well", "well position", "well_position", required=True)
cq = field("Cq", "Ct", "Cq mean", option="y")
if cq is None:
    metric = field("metric", required=True)
    df = df[df[metric].astype(str).str.strip().str.lower().isin(["ct","cq"])].copy()
    cq = field("value", required=True)
    if df.empty:
        raise ValueError("No Ct or Cq measurements found.")
if df[well].isna().any() or df[well].astype(str).str.strip().eq("").any():
    raise ValueError("A well identifier is required for each row.")
values = numeric(cq)
fig, summary = go.Figure(), []
for label, idx in groups(field("target","target name","assay"),field("channelId","reporter","channel"),
                         field("unit"),field("sample","sample name",option="group")):
    series = values.loc[idx]
    summary.append({"group":label, **describe(series), "supplied rows":len(idx), "distinct wells":df.loc[idx,well].nunique(), "unreported or invalid":int(series.isna().sum()),
                    "repeated well rows": int(df.loc[idx,well].duplicated().sum())})
    good = series.dropna()
    if len(summary) <= 16 and len(good):
        fig.add_scatter(x=df.loc[good.index,well].astype(str), y=good, mode="markers", name=label)
finish(summary, "Ct / Cq by reported group")
missing = values.isna()
if missing.any():
    table(df.loc[missing], "Unreported or invalid rows")
if fig.data:
    fig.update_layout(title=heading("Reported values by well"), xaxis_title="Well", yaxis_title="Ct / Cq")
    fig.show()
print("n counts numeric readings. Report the distinct well count for each group separately. Missing values have no inferred cause. No imputation or assumption that wells are replicates.")
