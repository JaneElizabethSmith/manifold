PROGRAM numeric_rung
	VAR_INPUT
	    input_number : real;
	END_VAR;

	VAR
	    magic_number : real;
	    comparison_number : real;
	END_VAR;

	VAR_OUTPUT
	    output_number : real;
	    output_bool : bool;
	END_VAR;

	RUNG simple_number_operation
	    NMI input_number;
	    ADD magic_number;
	    SUB magic_number;
	    MUL magic_number;
	    DIV magic_number;
	    NMO output_number;
	END_RUNG;

	RUNG simple_number_and_logic_operation
	    NMI input_number;
	    ADD magic_number;
	    SUB magic_number;
	    MUL magic_number;
	    DIV magic_number;
	    GRT comparison_number;
	    OTE output_bool;
	END_RUNG;
END_PROGRAM;
