/** @odoo-module **/

import { Payment } from "@point_of_sale/app/store/pos_store";
import { patch } from "@web/core/utils/patch";

// Extender el modelo Paymentline para persistir datos de Leal
// En Odoo 17, Paymentline es una propiedad de la clase Payment
patch(Payment.prototype, {
    // Sobrescribir export_as_JSON para incluir datos de Leal
    export_as_JSON() {
        const json = super.export_as_JSON();
        if (this.leal_redeem_data) {
            json.leal_redeem_data = JSON.stringify(this.leal_redeem_data);
        }
        return json;
    },

    // Sobrescribir init_from_JSON para restaurar datos de Leal
    init_from_JSON(json) {
        super.init_from_JSON(json);
        if (json.leal_redeem_data) {
            try {
                this.leal_redeem_data = JSON.parse(json.leal_redeem_data);
            } catch (error) {
                console.error("Error parsing leal_redeem_data:", error);
                this.leal_redeem_data = null;
            }
        }
    },

    // Método helper para establecer datos de Leal
    set_leal_redeem_data(data) {
        this.leal_redeem_data = data;
    },

    // Método helper para obtener datos de Leal
    get_leal_redeem_data() {
        return this.leal_redeem_data || null;
    }
});
