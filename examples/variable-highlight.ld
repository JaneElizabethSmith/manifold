PROGRAM variable_highlight
	// Test file for the variable highlighting.
	//
	// Select a variable and every element of the diagram that uses it lights up in amber:
	//   - in the text: click, double-click or select the name in its declaration (a VAR block);
	//     a name in a rung only selects that one element, it does not light up the others
	//   - in the table: open the Variables drawer and click a cell of its row
	// Renaming a variable in the table renames its uses here too.
	//
	// What each variable should light up (by rung):
	//   start_pb      start_motor (inside a BRANCH), start_warning, start_edge
	//   stop_pb       start_motor
	//   door_closed   start_motor, start_warning, ready_state
	//   seal          start_motor (contact in a BRANCH and the coil), run_motor
	//   t_run         run_motor: the TON call (the SCOPE line that reads its Q pin is not drawn
	//                 as an element of its own, so only the call lights up)
	//   run_time      run_motor: the PT argument of the TON call
	//   motor         run_motor (coil in the SCOPE), motor_lamp, ready_state
	//   lamp          motor_lamp and lamp_test_rung
	//   lamp_test     lamp_test_rung only: lamp_test is not lamp, a longer name is another variable
	//   spare         nothing: it is declared and never used
	//
	// Names in comments never count: start_pb, motor and lamp in this text are not uses.
	VAR_INPUT
		start_pb : bool;
		stop_pb : bool;
		door_closed : bool;
		lamp_test : bool;
	END_VAR;

	VAR_OUTPUT
		motor : bool;
		lamp : bool;
		warning : bool;
		ready : bool;
		started : bool;
	END_VAR;

	VAR
		seal : bool;
		run_time : time := T#3s;
		t_run : ton;
		spare : bool;
	END_VAR;

	// Seal-in: start_pb or the seal contact, stop_pb open, door closed
	RUNG start_motor
		BRANCH
			XIC start_pb;
		END_BRANCH;
		BRANCH
			XIC seal;
		END_BRANCH;
		JOIN OR;
		XIO stop_pb;
		XIC door_closed;
		OTE seal;
	END_RUNG;

	// A variable as a function block argument, and an instance read through a SCOPE
	RUNG run_motor
		XIC seal;
		TON t_run(PT := run_time);
		SCOPE t_run Q
			OTE motor;
		END_SCOPE;
	END_RUNG;

	// The same coil in two rungs, next to an input with a similar name
	RUNG motor_lamp
		XIC motor;
		OTE lamp;
	END_RUNG;

	RUNG lamp_test_rung
		XIC lamp_test;
		OTE lamp;
	END_RUNG;

	RUNG start_warning
		XIC start_pb;
		XIO door_closed;
		OTE warning;
	END_RUNG;

	// One scan per press of start_pb
	RUNG start_edge
		XIP start_pb;
		OTE started;
	END_RUNG;

	RUNG ready_state
		XIO motor;
		XIC door_closed;
		OTE ready;
	END_RUNG;
END_PROGRAM;
