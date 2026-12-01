PROGRAM not_element
	// Two request lines, each lighting its own indicator lamp. Either request
	// makes the "accepted" output true; the "rejected" output is its inverse.
	// A coil can sit inside a BRANCH (the lamp), the JOIN bar then feeds both
	// outputs, and NOT inverts the value on the side path that drives "rejected".
	VAR_INPUT
		req_a : bool;
		req_b : bool;
	END_VAR;

	VAR_OUTPUT
		lamp_a : bool;
		lamp_b : bool;
		accepted : bool;
		rejected : bool;
	END_VAR;

	RUNG request_check
		BRANCH
			XIC req_a;
			OTE lamp_a;
		END_BRANCH;
		BRANCH
			XIC req_b;
			OTE lamp_b;
		END_BRANCH;
		JOIN OR;
		SPLIT
			NOT;
			OTE rejected;
		END_SPLIT;
		OTE accepted;
	END_RUNG;
END_PROGRAM;
