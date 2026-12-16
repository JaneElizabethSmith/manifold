PROGRAM branches_splits
	// Branches are alternatives in parallel; a SPLIT sends the same value
	// down a side path while the main path carries on.
	VAR_INPUT
		start_pb : bool;
		stop_pb : bool;
		guard_closed : bool;
	END_VAR;

	VAR_OUTPUT
		motor : bool;
		run_lamp : bool;
		horn : bool;
		motor_ok : bool;
	END_VAR;

	VAR
		timer1 : ton := T#3s;
	END_VAR;

	// Seal-in: start OR motor already running, then stop and guard in series
	RUNG motor_seal_in
		BRANCH
			XIC start_pb;
		END_BRANCH;
		BRANCH
			XIC motor; // seal-in
		END_BRANCH;
		XIO stop_pb;
		XIC guard_closed;
		OTE motor;
	END_RUNG;

	// One condition drives three outputs: two on side paths, one on the main path
	RUNG motor_indication
		XIC motor;
		SPLIT
			OTE run_lamp;
		END_SPLIT;
		SPLIT
			TON timer1(PT := T#3s);
			OTE horn;
		END_SPLIT;
		OTE motor_ok;
	END_RUNG;
END_PROGRAM;
