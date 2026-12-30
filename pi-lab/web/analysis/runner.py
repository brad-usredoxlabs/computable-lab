"""Only executed inside a new Bubblewrap namespace. No host paths or credentials."""
import base64
import contextlib
import ctypes as c
import io
import json
import sys
import traceback


def restrict():
    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = c.c_void_p
    ctx = c.c_void_p(lib.seccomp_init(0x00050001))  # default EPERM
    if not ctx:
        raise RuntimeError("seccomp unavailable")
    for name in """read write close fstat newfstatat stat lstat statx lseek pread64 pwrite64
        mmap mprotect munmap brk mremap madvise rt_sigaction rt_sigprocmask rt_sigreturn
        sigaltstack futex clock_gettime clock_nanosleep nanosleep gettimeofday time
        getpid gettid getuid geteuid getgid getegid getppid uname getrandom
        openat getdents64 readlink readlinkat access faccessat faccessat2 getcwd chdir
        mkdir mkdirat rmdir unlink unlinkat rename renameat renameat2 ftruncate fsync
        fcntl dup dup2 dup3 readv writev sched_getaffinity sched_yield getrusage
        getrlimit prlimit64 sysinfo statfs fstatfs restart_syscall exit exit_group""".split():
        nr = lib.seccomp_syscall_resolve_name(name.encode())
        if nr < 0 or lib.seccomp_rule_add(ctx, 0x7fff0000, nr, 0):
            raise RuntimeError("Cannot configure isolation")
    if lib.seccomp_load(ctx):
        raise RuntimeError("Cannot enforce isolation")


restrict()
sys.path.insert(0, "/packages")
request = json.load(sys.stdin)
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import numpy as np

figures = []
tables = []
log = io.StringIO()


def table(value, name="Data"):
    df = pd.DataFrame(value)
    if len(tables) >= 8 or len(df.columns) > 100 or df.size > 100000:
        raise ValueError("Table exceeds display limits")
    tables.append(dict(name=str(name)[:100], **json.loads(df.to_json(orient="split", date_format="iso"))))


def display(value):
    if isinstance(value, (pd.DataFrame, pd.Series)):
        table(value)
    elif hasattr(value, "to_plotly_json"):
        traces = []
        for t in value.data:
            if t.type not in ("scatter", "bar"):
                raise ValueError("Use scatter, line or bar traces with Plotly, or use matplotlib")
            traces.append(dict(type=t.type, name=t.name, mode=t.mode if t.type == "scatter" else None,
                               x=list(t.x) if t.x is not None else list(range(len(t.y))), y=list(t.y)))
        layout = value.layout
        figures.append(dict(type="plotly", traces=traces, title=layout.title.text,
                            x=layout.xaxis.title.text, y=layout.yaxis.title.text,
                            xlog=layout.xaxis.type == "log", ylog=layout.yaxis.type == "log"))
    elif hasattr(value, "savefig"):
        render(value)
        plt.close(value)
    else:
        print(value)


def render(fig):
    png, svg = io.BytesIO(), io.StringIO()
    fig.savefig(png, format="png", dpi=160, bbox_inches="tight")
    fig.savefig(svg, format="svg", bbox_inches="tight")
    figures.append(dict(type="image", png=base64.b64encode(png.getvalue()).decode(), svg=svg.getvalue()))


try:
    with contextlib.redirect_stdout(log):
        import plotly.basedatatypes
        plotly.basedatatypes.BaseFigure.show = lambda self, *a, **kw: display(self)
        def show(*args, **kwargs):
            for number in plt.get_fignums():
                display(plt.figure(number))
        plt.show = show
        datasets = {item["id"]: pd.DataFrame(item["rows"]) for item in request["inputs"]}
        df = pd.concat([v.assign(_source=k) for k, v in datasets.items()], ignore_index=True) if datasets else pd.DataFrame()
        env = dict(__name__="__main__", np=np, pd=pd, plt=plt, table=table, display=display,
                   datasets=datasets, df=df)
        exec(compile(request["code"], "analysis.py", "exec"), env)
        show()
        if not tables and isinstance(env.get("df"), pd.DataFrame) and not env["df"].empty:
            table(env["df"].head(500), "Data preview")
    print(json.dumps(dict(figures=figures, tables=tables, log=log.getvalue()[:16000]), default=lambda v: v.item() if isinstance(v, np.generic) else str(v), allow_nan=False))
except BaseException:
    print(json.dumps(dict(error=traceback.format_exc()[-3000:])))
