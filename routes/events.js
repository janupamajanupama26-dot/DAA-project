
const express = require("express");
const router = express.Router();
const db = require("../config/db");

const ORGANIZER_ID = 1;

// GET: Retrieve all events
router.get("/", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT
                event_id,
                event_name,
                event_date,
                start_time,
                end_time,
                venue,
                budget,
                status
             FROM events
             WHERE organizer_id = ?
             ORDER BY event_id DESC`,
            [ORGANIZER_ID]
        );

        res.json({
            success: true,
            count: rows.length,
            events: rows
        });
    } catch (error) {
        console.error("Event retrieval error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve events."
        });
    }
});

// POST: Register a new event
router.post("/", async (req, res) => {
    try {
        const {
            event_name,
            event_date,
            start_time,
            end_time,
            venue,
            budget
        } = req.body;

        const amount = Number(budget);

        if (
            !event_name?.trim() ||
            !event_date ||
            !start_time ||
            !end_time ||
            !venue?.trim() ||
            !Number.isFinite(amount) ||
            amount <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Please provide valid event details."
            });
        }

        if (start_time >= end_time) {
            return res.status(400).json({
                success: false,
                message: "End time must be later than start time."
            });
        }

        const [result] = await db.query(
            `INSERT INTO events
            (
                organizer_id,
                event_name,
                event_date,
                start_time,
                end_time,
                venue,
                budget,
                status
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending')`,
            [
                ORGANIZER_ID,
                event_name.trim(),
                event_date,
                start_time,
                end_time,
                venue.trim(),
                amount
            ]
        );

        res.status(201).json({
            success: true,
            message: "Event registered successfully.",
            event_id: result.insertId
        });

    } catch (error) {
        console.error("Event creation error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to register event."
        });
    }
});

module.exports = router;
