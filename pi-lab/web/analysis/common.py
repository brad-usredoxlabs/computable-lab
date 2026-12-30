import plotly.graph_objects as go

if example and datasets:
    raise ValueError("Synthetic demos do not analyze real inputs. Choose an instrument tool to use the selected data.")
if not example and df.empty:
    raise ValueError("Select an imported table or supply measurement IDs.")
if not example and len(datasets) > 1:
    names = [set(frame.columns) for frame in datasets.values()]
    if any(cols != names[0] for cols in names):
        raise ValueError("Use matching columns across sources or analyze them separately.")

def field(*aliases, option=None, required=False):
    if option and options.get(option):
        aliases = [options[option]]
        required = True
    for alias in aliases:
        for col in df.columns:
            if str(col).casefold() == alias.casefold():
                return col
    if required:
        raise ValueError("Missing column " + " or ".join(aliases) + ". Available: " + ", ".join(df.columns))

def numeric(col):
    return pd.to_numeric(df[col], errors="coerce").replace([np.inf, -np.inf], np.nan)

def groups(*cols):
    keys = list(dict.fromkeys(["_source"] + [c for c in cols if c]))
    labels = df[keys].fillna("").astype(str)
    if len(labels.drop_duplicates()) > 500:
        raise ValueError("Choose a grouping column with at most 500 distinct groups.")
    for values, block in labels.groupby(keys, sort=False, dropna=False):
        yield " · ".join(str(v) for v in values if v != ""), block.index

def heading(text):
    return ("Synthetic example · " if example else "") + text

def describe(values):
    return {"n": int(values.count()), "mean": values.mean(), "median": values.median(),
            "SD": values.std(ddof=1), "min": values.min(), "max": values.max()}

def finish(summary, name):
    if not summary:
        raise ValueError("No matching rows.")
    result = pd.DataFrame(summary)
    table(result, name)
    print(heading(name), "·", len(df), "input rows. First 10 groups:")
    print(result.head(10).to_string(index=False))
    if len(summary) > 16:
        print("Only the first 16 groups are plotted. See the table for all groups.")
