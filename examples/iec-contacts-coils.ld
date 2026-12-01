PROGRAM iec_contacts_coils
	// All IEC 61131-3 contacts and coils.
	//
	//   contacts  XIC --| |--   XIO --|/|--   XIP --|P|--   XIN --|N|--
	//   coils     OTE --( )--   OTD --(/)--   OTL --(S)--   OTU --(R)--   OTP --(P)--   OTN --(N)--
	VAR_INPUT
		start_pb : bool;
		stop_pb : bool;
		sensor : bool;
	END_VAR;

	VAR_OUTPUT
		motor : bool;
		idle_lamp : bool;
		started : bool;
		stopped : bool;
		counted : bool;
		alarm : bool;
	END_VAR;

	// Normal and negated coil: the lamp is on while the motor is off
	RUNG motor_and_lamp
		XIC start_pb;
		XIO stop_pb;
		SPLIT
			OTD idle_lamp;
		END_SPLIT;
		OTE motor;
	END_RUNG;

	// Set and reset coils keep their value
	RUNG latch_alarm
		XIC sensor;
		OTL alarm;
	END_RUNG;

	RUNG unlatch_alarm
		XIC stop_pb;
		OTU alarm;
	END_RUNG;

	// Transition-sensing contacts: one scan per edge of the input
	RUNG on_press
		XIP start_pb;
		OTE started;
	END_RUNG;

	RUNG on_release
		XIN start_pb;
		OTE stopped;
	END_RUNG;

	// Transition-sensing coils: one scan per edge of the rung
	RUNG sensor_edges
		XIC sensor;
		OTP counted;
	END_RUNG;

	RUNG sensor_clear_edge
		XIC sensor;
		OTN counted;
	END_RUNG;
END_PROGRAM;
