### Corpus 2 For the AI loop.

This is a workflow.  These propmts are meant to follow one another being part of a single experimental setup.  Do not clear context between prompts.

## Prompt 1

Surface: Event Editor
Bench: Single SBS plate manual
Prompt:  Add a 96-well plate to the deck.
Expectation: I can see visually that a 96-well plate has been added to the deck.

Prompt 2:

Activity:  Select a range of wells (A2-H5) (using the mouse you have to select A2 then shift-click H5)
Expectation:  Tyhe range of selected wells is highlighted in yellow.
Prompt: Add 100 ul of DMEM
Activity:  Select Thermo DMEM from the clarifier, that's a vendor pruct, fine here.
Acivity: Wait for LLM.
Expectation: Shorthand prompt is returned specifying the newly minted vendor term and the well selections.  At this point, the highlighted wells should display a tooltip with the 100ul of DMEM highlighted.
Acitivty:  Accept the proposal.
Activity:  A mouseover of the selected wells should now display "100 uL DMEM"

## Prompt 2

Context:  This is a continuation of prompt 1, we are iteratively building an experiment.
Prompt:  Add 1uL of 1mM clofibrate in DMSO to wells E2-H5.
Activity:  Optionally, if there is no 1mM clofibrate material we specify what to mint.
Expectation: The events will come back from the LLM turn with the 1mM clofibrate ghosted into the wells.  Mouseover of a well will show the final concentration of clofibrate as well as the components.
Activity: Click on well A1 to select IT.
Expectation:  Wells A2-D5 will be a single color block.  Mousing over them will show the 100ul of DMEM only.
Expectation:  Wells E2-H5 will be a single color block of a DIFFERENT color.  Mousing over them will show the tooltip with 100ul of DMEM (~99%) plus 1ul of DMSO (~0.9%) and the final concentration of clofibrate.

## Prompt 3

Goals:  Testing an item (cells) measured in units rather than volume.  Also, cells are adherent so the media can be removed and replaced but the cells remain.
Context:  Cells are released from their flasks using an enzyme called trypsin-EDTA, a proteinase with a chelator, this is a vendor product.  The trypsin reaction hurts the cells and so we quench it using a mixture that is 90% DMEM and 10% FGBS (Fetal Bovine Serum).
Context: The cell culture protocol follows: "Cell Seeding Protocol".
Activity: Add the cell seeding protocol to the list of protocols followed in this run.  That protocol produces a parameter:  cells/ul.  we will assume for these purposes that cells/ul is 483.
Prompt:  Add 10,000 HepG2 cells to wells A2-H5
Expectation: The next add material will be 20.7 ul of the 50:50 mix of (Trypsin-EDTA):(90% DMEM) + (10% FBS) containing 483 cells/ul.
Activity: accept.
Expectation:  Upon mouseover of any well (that is in A2-H5), the tooltip will show the 10,000 HepG2 cells and the final concentrations of FBS, DMEM, Trypsin-EDTA (~8.6%, ~82.9%, ~8.6%).  The wells E2-H5 will also show ~0.7% DMSO.

## Prompt 3

Prompt: Incubate the cells for 24 hours in the 37 degree, 5% CO2 incubator.
Expectation: The incubation event will be added to the plates event graph.  There will be an obvious visual representation of plate events in the timeline (incubate, shake, vortex)

## Prompt 4




### Cell Seeding protocol:
**Materials:**
1. T25 vial of growing cells
2. Trypsin-EDTA
3. DMEM with 10% FBS

**Steps:**
1. Warm the Trypsin-EDTA and DMEM with 10% FBS to 37C in a water bath
2. When warm, remove the T25 flask from the 37 degree, 5% CO2 incubator
3. Aspirate off cell medium and discard
4. Add 2ml of trypsin-EDTA
5. Incubate 2 minutes in 37 degree incubator
6. Quench reaction by adding 2 mls of DMEM with 10% FBS
7. Use a hemocytometer to count the cells per ul
