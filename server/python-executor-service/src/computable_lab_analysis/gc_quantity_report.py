"""Keep vial concentration, dilution correction and FAME mass bases distinct.

The existing quantification module owns calibration inversion/range decisions.
Its legacy multiplier/dilution reporting convention is not reinterpreted here.
This method consumes model amounts directly and explicitly MULTIPLIES by the
reviewed physical sample dilution factor, then applies declared preparation data.
No fatty-acid molecular-weight conversion or recovery claim is inferred.
"""
import math
from .quantification import quantify_peaks
from .calibration_fit import load_structured_input
from .gc_calibration import IsolatedOutputs

def quantity_report(rows, preparation, amount_column):
    dilution=preparation['dilutionFactor'];multiplier=preparation['multiplier']
    for value in [dilution,multiplier]:
        if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or value<=0:raise ValueError('PREPARATION_INVALID')
    result=[]
    for row in rows:
        if not row.get('compound_label'):continue
        amount=row.get(amount_column);corrected=amount*dilution*multiplier if amount is not None else None
        item=dict(row,vial_concentration_ng_ul=amount,prepared_sample_concentration_ng_ul=corrected)
        if preparation.get('extractVolumeUl') is not None:
            mass=corrected*preparation['extractVolumeUl'] if corrected is not None else None;item['fame_mass_ng']=mass
            if preparation.get('sampleMassMg') is not None:item['fame_mass_percent_of_original_sample']=mass/1_000_000/preparation['sampleMassMg']*100 if mass is not None else None
        result.append(item)
    return dict(columns=list(result[0]) if result else [],rows=result,amount_unit='ng/uL',mass_basis='FAME',interpretation='Provisional calibrated concentrations; original-sample FAME mass requires the explicit preparation factors. No fatty-acid conversion or recovery is inferred.',preparation=preparation)

def quantified_report(ctx,params):
    core={k:v for k,v in params.items() if k!='report'}
    collection=load_structured_input(ctx.input('calibration_model'),params)
    all_rows=[]
    for target in core['targets']:
        models=[item for item in collection['models'] if item['compound_ref']==target['compound_ref']]
        if len(models)!=1:raise ValueError('CALIBRATION_IDENTITY_UNRESOLVED')
        scoped=IsolatedOutputs(ctx,{'calibration_model':models[0]['model']})
        quantified=quantify_peaks(scoped,dict(core,targets=[target]))
        all_rows.extend(quantity_report(quantified['rows'],params['report'],quantified['amt_col'])['rows'])
    result=dict(columns=list(all_rows[0]) if all_rows else [],rows=all_rows,amount_unit='ng/uL',mass_basis='FAME',preparation=params['report'],interpretation='Provisional per-compound calibration; dilution applied once; no fatty-acid conversion or recovery inferred.')
    ctx.publish('gc_quantity_report',result,kind='table')
    ctx.view('gc_quantity_report','table',artifact='gc_quantity_report')
    return result
