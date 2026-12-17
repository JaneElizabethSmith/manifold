PROGRAM user_types
	VAR
		state : machine_state_t := machine_state_t#stopped;
		plant : plant_t;
		drive : drive_fb;
	END_VAR;

	LOOP update_plant
		drive.enable := TRUE;
		drive.target := plant.sensors[0].value;
		plant.sensors[1].value := drive.feedback;
		state := machine_state_t#running;
	END_LOOP;
END_PROGRAM;
