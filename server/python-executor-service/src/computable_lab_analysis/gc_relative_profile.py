"""Reviewed relative response correction, without absolute concentration claims.

For selected matched peaks q_i = (sample_area_i / standard_area_i) * w_i.
The common unknown standard dilution cancels only when normalizing q_i over
that explicitly selected set. This assumes comparable response and preparation;
it neither fits a calibration curve nor recovers unresolved compounds.
"""
import math
from .calibration_fit import load_structured_input, _peak_table_shape

def relative_values(standard, sample, matches):
    rows=[];seen_standard=set();seen_sample=set();seen_compound=set()
    def area(table,peak):
        found=[row for row in table if row['peak']==peak]
        if len(found)!=1:raise ValueError('AMBIGUOUS_PEAK_MATCH: select one measured peak')
        row=found[0];value=row.get('area_pa_min')
        if row.get('saturated') or isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or value<=0:
            raise ValueError('UNUSABLE_AREA: selected peak has no usable positive area')
        return value
    for match in matches:
        sid,tid=match['standardPeak'],match['samplePeak'];compound=match['compoundRef'];identity=compound['id']
        if sid in seen_standard or tid in seen_sample or identity in seen_compound:raise ValueError('DUPLICATE_MATCH: one compound and one peak per assignment')
        seen_standard.add(sid);seen_sample.add(tid);seen_compound.add(identity)
        weight=match['nominalFraction']
        if isinstance(weight,bool) or not isinstance(weight,(int,float)) or not math.isfinite(weight) or not 0<weight<=1:raise ValueError('INVALID_REFERENCE_FRACTION')
        std=area(standard,sid);sam=area(sample,tid)
        rows.append(dict(compound_ref=compound,compound_label=compound.get('label',identity),standard_peak=sid,sample_peak=tid,standard_area_pa_min=std,sample_area_pa_min=sam,reference_mass_fraction=weight,relative_response=sam/std*weight))
    if not rows:raise ValueError('NO_MATCHES')
    total=math.fsum(row['relative_response'] for row in rows);signal=math.fsum(row['sample_area_pa_min'] for row in rows)
    for row in rows:
        row['response_corrected_fraction_pct']=row['relative_response']/total*100
        row['signal_fraction_pct']=row['sample_area_pa_min']/signal*100
    return dict(columns=list(rows[0]),rows=rows,basis='selected-matched-components',amount_unit='relative-response-units',interpretation='Provisional relative response profile; not an absolute concentration or percentage of the original sample.',selected_response_total=total,selected_signal_area_pa_min=signal)

def relative_profile(ctx, params):
    _,standard=_peak_table_shape(load_structured_input(ctx.input('standard'),params),'standard')
    _,sample=_peak_table_shape(load_structured_input(ctx.input('sample'),params),'sample')
    result=relative_values(standard,sample,params['matches'])
    ctx.publish('relative_profile',result,kind='table')
    ctx.view('relative_profile','table',artifact='relative_profile')
    ctx.metric('matched_compounds',len(result['rows']),unit='compounds')
    return result
