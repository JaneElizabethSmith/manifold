PROGRAM scope_ladder
	// SCOPE connects ladder logic to ONE pin of a function block instance.
	// Call the block first; its consecutive SCOPEs then drive or read its side pins.
	// Here a up/down counter tracks parts in a bay: sensors count up and down,
	// a reset button clears it, and coils read the counter's outputs.
	VAR_INPUT
		part_in : bool;
		part_out : bool;
		reset_pb : bool;
		manual_unload : bool;
	END_VAR;

	VAR_OUTPUT
		bay_full : bool;
		bay_empty : bool;
		not_empty_lamp : bool;
	END_VAR;

	VAR
		bay : ctud;
		latch1 : sr;
	END_VAR;

	// part_in rides the rung wire into CU. CD, R and LD are fed through SCOPEs,
	// and QU/QD are read through SCOPEs that end in coils.
	RUNG bay_counter
		XIC part_in;
		CTUD bay(PV := 10);
		SCOPE bay CD
			XIC part_out;
		END_SCOPE;
		SCOPE bay R
			XIC reset_pb;
		END_SCOPE;
		SCOPE bay QU
			OTE bay_full;
		END_SCOPE;
		SCOPE bay QD
			OTE bay_empty;
		END_SCOPE;
	END_RUNG;

	// A SCOPE body can hold any rung logic: contacts in series, BRANCH, SPLIT.
	// The rung wire sets the SR latch (S1); its reset (R) is "reset button OR a
	// manual unload". The latch output Q1 is read through a SCOPE that ends in a coil.
	RUNG load_latch
		XIC part_in;
		SR latch1();
		SCOPE latch1 R
			BRANCH
				XIC reset_pb;
			END_BRANCH;
			BRANCH
				XIC manual_unload;
			END_BRANCH;
			JOIN OR;
		END_SCOPE;
		SCOPE latch1 Q1
			OTE not_empty_lamp;
		END_SCOPE;
	END_RUNG;
END_PROGRAM;
