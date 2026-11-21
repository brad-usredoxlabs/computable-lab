"""Fit one provisional response curve per compound using the existing fitter.

A mix is one physical calibration level, not several concentrations on a shared
curve. Each component retains its own response factor and standard identity.
"""
import copy
from types import SimpleNamespace
from .calibration_fit import fit_calibration

class IsolatedOutputs:
    """Reuse the native engine without publishing collisions between compounds."""
    def __init__(self, parent, overrides=None):
        self.parent=parent;self.overrides=overrides or {};self.metrics=[]
    def __getattr__(self,key):return getattr(self.parent,key)
    def input(self,name):
        original=self.parent.input(name)
        if name not in self.overrides:return original
        return SimpleNamespace(name=name,inline=self.overrides[name],path=None,meta=original.meta)
    def publish(self,*args,**kwargs):pass
    def view(self,*args,**kwargs):pass
    def metric(self,name,value,**kwargs):self.metrics.append(dict(name=name,value=value))
    def manifest(self):return SimpleNamespace(metrics=self.metrics)

def fit_from_facts(ctx, parameters):
    params=copy.deepcopy(parameters);facts=params.pop('facts');levels=params.pop('levels');models=[];rows=[]
    for level in levels:
        fraction=level.pop('nominal_fraction');level['amount']=facts['stockConcentrationNgUl']*fraction/facts['standardDilution']
        fitted=fit_calibration(IsolatedOutputs(ctx),dict(params,levels=[level]))
        models.append(dict(compound_ref=level['compound_ref'],compound_label=level['compound_label'],model=fitted['model']))
        rows.extend(fitted['table_rows'])
    summary=[dict(compound_ref=item['compound_ref'],compound_label=item['compound_label'],model=item['model']['model'],coefficients=item['model']['coefficients'],amount_unit='ng/uL',x_min=item['model']['x_min'],x_max=item['model']['x_max']) for item in models]
    payload=dict(columns=list(summary[0]) if summary else [],rows=summary,amount_unit='ng/uL',models=models,facts=facts,calibration_scope='provisional-single-level-per-compound')
    ctx.publish('calibration_model',payload,kind='table');ctx.view('calibration_model','table',artifact='calibration_model')
    ctx.publish('calibration_table',dict(columns=list(rows[0]) if rows else [],rows=rows),kind='table');ctx.view('calibration_table','table',artifact='calibration_table')
    return payload
