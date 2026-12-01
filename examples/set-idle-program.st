PROGRAM set_idle_program
	VAR_IN_OUT
		struct_variable : some_struct_type;
		another_struct_variable : some_struct_type;
	END_VAR;

	LOOP main_function
		struct_variable.run := FALSE;
	END_LOOP;
END_PROGRAM;
