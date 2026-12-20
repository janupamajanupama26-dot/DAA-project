
const express = require("express");
const router = express.Router();
const db = require("../config/db");

// GET: Retrieve all equipment
router.get("/", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT
                equipment_id,
                equipment_name,
                category,
                total_quantity,
                available_quantity,
                rental_cost,
                condition_status
            FROM equipment
            ORDER BY equipment_id DESC
        `);

        res.json({
            success: true,
            count: rows.length,
            equipment: rows
        });

    } catch (error) {
        console.error("Equipment retrieval error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to retrieve equipment.",
            error: error.message || error.code || String(error)
        });
    }
});

// POST: Add new equipment
router.post("/", async (req, res) => {
    try {
        const {
            equipment_name,
            category,
            total_quantity,
            rental_cost,
            condition_status
        } = req.body;

        const quantity = Number(total_quantity);
        const cost = Number(rental_cost);

        if (
            !equipment_name ||
            !Number.isInteger(quantity) ||
            quantity <= 0 ||
            !Number.isFinite(cost) ||
            cost < 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid equipment name, quantity and rental cost."
            });
        }

        const condition = condition_status || "Good";

        if (!["Good", "Fair", "Damaged"].includes(condition)) {
            return res.status(400).json({
                success: false,
                message: "Invalid equipment condition."
            });
        }

        const [result] = await db.query(
            `INSERT INTO equipment
            (
                equipment_name,
                category,
                total_quantity,
                available_quantity,
                rental_cost,
                condition_status
            )
            VALUES (?, ?, ?, ?, ?, ?)`,
            [
                equipment_name.trim(),
                category || null,
                quantity,
                quantity,
                cost,
                condition
            ]
        );

        res.status(201).json({
            success: true,
            message: "Equipment added successfully.",
            equipment_id: result.insertId
        });

    } catch (error) {
        console.error("Equipment creation error:", error);

        res.status(500).json({
            success: false,
            message: "Unable to add equipment.",
            error: error.message || error.code || String(error)
        });
    }
});

module.exports = router;
