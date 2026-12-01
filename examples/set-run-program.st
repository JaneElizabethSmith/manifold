PROGRAM set_run_program
	VAR_IN_OUT
		struct_variable : some_struct_type;
	END_VAR;

	LOOP main_function
		struct_variable.run := TRUE;
	END_LOOP;
END_PROGRAM;
