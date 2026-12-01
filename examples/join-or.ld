PROGRAM join_or
	// Boolean example: JOIN OR combines boolean branch results; it is not a numeric join.
	// For numeric joins, see join-numeric.ld.
	// Two groups of branches in a row. Each group is closed by JOIN OR,
	// so the first group's result feeds the second group, in series.
	VAR_INPUT
		a : bool;
		b : bool;
		c : bool;
		d : bool;
		e : bool;
	END_VAR;

	VAR_OUTPUT
		alarm : bool;
	END_VAR;

	// (a AND b) OR c, then d OR (NOT e)
	RUNG two_groups
		BRANCH
			XIC a;
			XIC b;
		END_BRANCH;
		BRANCH
			XIC c;
		END_BRANCH;
		JOIN OR;
		BRANCH
			XIC d;
		END_BRANCH;
		BRANCH
			XIO e;
		END_BRANCH;
		JOIN OR;
		OTL alarm;
	END_RUNG;

	// A bypass wire: the empty branch lets the rung through when the other path is open
	RUNG with_bypass
		BRANCH
			XIC a;
			XIC b;
		END_BRANCH;
		BRANCH
		END_BRANCH;
		JOIN OR;
		OTE alarm;
	END_RUNG;

	// A nested group inside a branch
	RUNG nested
		BRANCH
			XIC a;
			BRANCH
				XIC b;
			END_BRANCH;
			BRANCH
				XIC c;
			END_BRANCH;
			JOIN OR;
		END_BRANCH;
		BRANCH
			XIC d;
		END_BRANCH;
		JOIN OR;
		OTE alarm;
	END_RUNG;
END_PROGRAM;
