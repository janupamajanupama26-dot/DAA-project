
const express = require("express");
const router = express.Router();
const db = require("../config/db");

const ORGANIZER_ID = 1;

const ALLOWED_STATUSES = [
    "Pending",
    "Approved",
    "Completed",
    "Cancelled"
];

function validId(value) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validateEvent(data) {
    const name = String(data.event_name || "").trim();
    const date = String(data.event_date || "");
    const start = String(data.start_time || "");
    const end = String(data.end_time || "");
    const venue = String(data.venue || "").trim();
    const budget = Number(data.budget);

    if (
        !name ||
        name.length > 150 ||
        !date ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !start ||
        !/^\d{2}:\d{2}$/.test(start) ||
        !end ||
        !/^\d{2}:\d{2}$/.test(end) ||
        !venue ||
        venue.length > 200 ||
        !Number.isFinite(budget) ||
        budget <= 0
    ) {
        return null;
    }

    if (start >= end) {
        return null;
    }

    return {
        event_name: name,
        event_date: date,
        start_time: start,
        end_time: end,
        venue,
        budget
    };
}

// GET: Retrieve all events
router.get("/", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT
                event_id,
                event_name,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                TIME_FORMAT(start_time, '%H:%i') AS start_time,
                TIME_FORMAT(end_time, '%H:%i') AS end_time,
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

// POST: Create an event
router.post("/", async (req, res) => {
    try {
        const event = validateEvent(req.body);

        if (!event) {
            return res.status(400).json({
                success: false,
                message: "Enter valid event details. End time must be later than start time and budget must be positive."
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
                event.event_name,
                event.event_date,
                event.start_time,
                event.end_time,
                event.venue,
                event.budget
            ]
        );

        res.status(201).json({
            success: true,
            message: "Event created successfully.",
            event_id: result.insertId
        });
    } catch (error) {
        console.error("Event creation error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to create event."
        });
    }
});

// PUT: Update an event
router.put("/:id", async (req, res) => {
    const eventId = validId(req.params.id);

    if (!eventId) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    const event = validateEvent(req.body);
    const status = req.body.status || "Pending";

    if (!event || !ALLOWED_STATUSES.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Enter valid event details and status."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [existing] = await connection.query(
            `SELECT
                event_id,
                DATE_FORMAT(event_date, '%Y-%m-%d') AS event_date,
                TIME_FORMAT(start_time, '%H:%i') AS start_time,
                TIME_FORMAT(end_time, '%H:%i') AS end_time
             FROM events
             WHERE event_id = ? AND organizer_id = ?
             FOR UPDATE`,
            [eventId, ORGANIZER_ID]
        );

        if (existing.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const scheduleChanged =
            existing[0].event_date !== event.event_date ||
            existing[0].start_time !== event.start_time ||
            existing[0].end_time !== event.end_time;

        if (scheduleChanged) {
            const [allocationRows] = await connection.query(
                `SELECT allocation_id
                 FROM allocations
                 WHERE event_id = ?
                 LIMIT 1`,
                [eventId]
            );

            const [bookingRows] = await connection.query(
                `SELECT booking_id
                 FROM bookings
                 WHERE event_id = ?
                   AND booking_status IN ('Pending', 'Confirmed')
                 LIMIT 1`,
                [eventId]
            );

            if (
                allocationRows.length > 0 ||
                bookingRows.length > 0
            ) {
                await connection.rollback();
                transactionStarted = false;

                return res.status(409).json({
                    success: false,
                    message: "Release existing allocations and bookings before changing the event date or time."
                });
            }
        }

        await connection.query(
            `UPDATE events
             SET event_name = ?,
                 event_date = ?,
                 start_time = ?,
                 end_time = ?,
                 venue = ?,
                 budget = ?,
                 status = ?
             WHERE event_id = ? AND organizer_id = ?`,
            [
                event.event_name,
                event.event_date,
                event.start_time,
                event.end_time,
                event.venue,
                event.budget,
                status,
                eventId,
                ORGANIZER_ID
            ]
        );

        await connection.commit();
        transactionStarted = false;

        res.json({
            success: true,
            message: "Event updated successfully.",
            event_id: eventId
        });
    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback().catch(() => {});
        }

        console.error("Event update error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to update event."
        });
    } finally {
        if (connection) connection.release();
    }
});

// DELETE: Delete an event without dependent records
router.delete("/:id", async (req, res) => {
    const eventId = validId(req.params.id);

    if (!eventId) {
        return res.status(400).json({
            success: false,
            message: "Invalid event ID."
        });
    }

    let connection;
    let transactionStarted = false;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [events] = await connection.query(
            `SELECT event_id
             FROM events
             WHERE event_id = ? AND organizer_id = ?
             FOR UPDATE`,
            [eventId, ORGANIZER_ID]
        );

        if (events.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Event not found."
            });
        }

        const [requirements] = await connection.query(
            `SELECT requirement_id
             FROM event_requirements
             WHERE event_id = ?
             LIMIT 1`,
            [eventId]
        );

        const [allocations] = await connection.query(
            `SELECT allocation_id
             FROM allocations
             WHERE event_id = ?
             LIMIT 1`,
            [eventId]
        );

        const [bookings] = await connection.query(
            `SELECT booking_id
             FROM bookings
             WHERE event_id = ?
             LIMIT 1`,
            [eventId]
        );

        if (
            requirements.length > 0 ||
            allocations.length > 0 ||
            bookings.length > 0
        ) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: "This event has requirements, allocations or booking history. It cannot be deleted. Change its status to Cancelled instead."
            });
        }

        await connection.query(
            `DELETE FROM events
             WHERE event_id = ? AND organizer_id = ?`,
            [eventId, ORGANIZER_ID]
        );

        await connection.commit();
        transactionStarted = false;

        res.json({
            success: true,
            message: "Event deleted successfully."
        });
    } catch (error) {
        if (connection && transactionStarted) {
            await connection.rollback().catch(() => {});
        }

        console.error("Event deletion error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to delete event."
        });
    } finally {
        if (connection) connection.release();
    }
});

module.exports = router;
