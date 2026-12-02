/*
 * Parser fixture used by the automated tests. The editor itself starts with an empty program;
 * runnable examples are available as files in the examples/ directory.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.IEC = root.IEC || {}).sample = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SAMPLE = `FUNCTION_BLOCK error_real
	VAR_INPUT
		in1 : real;
		in2 : real;
	END_VAR;
	VAR_OUTPUT
		out : real;
	END_VAR;
END_FUNCTION_BLOCK;

FUNCTION_BLOCK pid_controller_user
	VAR_INPUT
		error : real;
		kp : real;
	END_VAR;
	VAR_OUTPUT
		signal : real;
	END_VAR;
END_FUNCTION_BLOCK;

VAR_INPUT
	start_pb : bool;
	stop_pb : bool;
END_VAR;

VAR_OUTPUT
	motor : bool;
	lamp : bool;
END_VAR;

VAR
	timer1 : ton := T#5s;
END_VAR;

// Start and stop with a seal-in
RUNG motor_seal_in
	BRANCH
		XIC start_pb;
	END_BRANCH;
	BRANCH
		XIC motor; // seal-in
	END_BRANCH;
	XIO stop_pb;
	OTE motor;
END_RUNG;

RUNG delayed_lamp
	XIC motor;
	TON timer1(PT := T#5s);
	SPLIT
		OTE lamp;
	END_SPLIT;
END_RUNG;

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

VAR
	error1 : error_real;
	pid1 : pid_controller_user;
END_VAR;

DIAGRAM temperature_controller
	error1(in1 := setpoint, in2 := feedback);
	pid1(error := error1.out, kp := 2.5, signal => control_signal);
END_DIAGRAM;

CHART motor_sequence
	INITIAL STEP idle
		TRANSITION TO running WHEN start_pb;
	END_STEP;

	STEP running
		ACTION NOW
			FOR motor;
		END_ACTION;
		ACTION LIM T#5s
			FOR boost;
		END_ACTION;
		TRANSITION TO stopping WHEN stop_pb;
		TRANSITION TO idle WHEN overload;
	END_STEP;

	STEP stopping
		ACTION RST
			FOR motor;
		END_ACTION;
		TRANSITION TO idle WHEN stopping.T >= T#2s;
	END_STEP;
END_CHART;
`;

  return { SAMPLE };
});
