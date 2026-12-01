PROGRAM join_numeric
	// Numeric JOIN examples. Each rung is independent and loads its own starting
	// value with NMI before combining the results of parallel branches.
	VAR_INPUT
		input_number : real;
	END_VAR;

	VAR_OUTPUT
		add_result : real;
		subtract_result : real;
		multiply_result : real;
		divide_result : real;
		over_threshold : bool;
	END_VAR;

	VAR
		add_offset : real := 10.0;
		scale_factor : real := 2.0;
		minuend_offset : real := 20.0;
		minuend_scale : real := 2.0;
		subtrahend_offset : real := 5.0;
		left_offset : real := 2.0;
		right_offset : real := 5.0;
		numerator_offset : real := 20.0;
		numerator_scale : real := 2.0;
		denominator_offset : real := 10.0;
		trip_threshold : real := 100.0;
	END_VAR;

	// JOIN ADD: (input_number + add_offset) + (input_number * scale_factor)
	RUNG join_add_numeric
		NMI input_number;
		BRANCH
			ADD add_offset;
		END_BRANCH;
		BRANCH
			MUL scale_factor;
		END_BRANCH;
		JOIN ADD;
		NMO add_result;
	END_RUNG;

	// JOIN SUB: the first branch is the minuend; later branches are subtracted
	// in source order: ((input_number + minuend_offset) * minuend_scale)
	// - (input_number + subtrahend_offset)
	RUNG join_sub_numeric
		NMI input_number;
		BRANCH
			ADD minuend_offset;
			MUL minuend_scale;
		END_BRANCH;
		BRANCH
			ADD subtrahend_offset;
		END_BRANCH;
		JOIN SUB;
		NMO subtract_result;
	END_RUNG;

	// JOIN MUL: (input_number + left_offset) * (input_number + right_offset)
	RUNG join_mul_numeric
		NMI input_number;
		BRANCH
			ADD left_offset;
		END_BRANCH;
		BRANCH
			ADD right_offset;
		END_BRANCH;
		JOIN MUL;
		NMO multiply_result;
	END_RUNG;

	// JOIN DIV: the first branch is the numerator; later branches are divisors.
	// Keep the denominator non-zero.
	// Result: ((input_number + numerator_offset) * numerator_scale)
	// / (input_number + denominator_offset)
	RUNG join_div_numeric
		NMI input_number;
		BRANCH
			ADD numerator_offset;
			MUL numerator_scale;
		END_BRANCH;
		BRANCH
			ADD denominator_offset;
		END_BRANCH;
		JOIN DIV;
		NMO divide_result;
	END_RUNG;

	// A numeric JOIN can be followed by a comparison. GRT changes the
	// accumulator to boolean, so finish with OTE rather than NMO.
	// Result: ((input_number + add_offset) + (input_number * scale_factor))
	// > trip_threshold
	RUNG join_numeric_then_compare
		NMI input_number;
		BRANCH
			ADD add_offset;
		END_BRANCH;
		BRANCH
			MUL scale_factor;
		END_BRANCH;
		JOIN ADD;
		GRT trip_threshold;
		OTE over_threshold;
	END_RUNG;
END_PROGRAM;
