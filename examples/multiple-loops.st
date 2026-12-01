PROGRAM multiple_loops
	VAR_INPUT
		part_in : bool;
		part_out : bool;
		reset_pb : bool;
		manual_load : bool;
	END_VAR;

	VAR_OUTPUT
		load_active : bool;
		unload_active : bool;
	END_VAR;

	LOOP set_true
		reset_pb := TRUE;
	END_LOOP;

	LOOP control_load
		IF part_in AND manual_load THEN
			load_active := TRUE;
		ELSE
			load_active := FALSE;
		END_IF;
	END_LOOP;

	LOOP control_unload
		IF part_out AND NOT manual_load THEN
			unload_active := TRUE;
		ELSE
			unload_active := FALSE;
		END_IF;
	END_LOOP;
END_PROGRAM;
